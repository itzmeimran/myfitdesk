# Smart Access (eSSL biometric integration)

## Authoritative deployment state — updated 20 Nov 2026

A read-only live-catalog audit supersedes the older deployment statements retained in the dated
handoffs below. Dev and production both contain the Smart Access schema/function chain from `0121`
through `0155`, plus `0156`, `0157`, `0160`–`0163`, and `0166`–`0168`. The application-state
checks included the active `0154` inventory-refresh cron, current staff
enrollment/removal helpers after `0167` replaced the insert guard, Realtime publications and current
function privileges. Re-run `supabase/apply/deployment_matrix_readonly.sql` with the explicit project
reference for the current matrix. This proves database deployment only; dated physical-device
acceptance gaps below remain open unless their own evidence says otherwise.

**Current acceptance correction, 21 Nov 2026:** the owner confirms an archived member is blocked
and cannot gain entry. This closes the archived-member access case (shared board D1 and acceptance
item 6); no corrective code or database change was required, and the archive operation continues to
preserve attendance, payment and membership history. The 28 Oct observation that an archived member
could still verify is retained below as historical evidence but is superseded for current status.
Enrollment-ID replacement implementation is now complete locally as migration `0171`: a user must
remove the old ID from one selected device, the existing guarded-removal flow must prove its absence
with complete before/after inventory, and only then can a replacement ID be linked. The flow disables
the old identity immediately, rejects legacy direct edits/unlinks, uses a device-scoped transaction
lock, and leaves other devices and branches unchanged. Focused Postgres invariants pass. `0171` was
applied to dev `pgedlnxuuelmtpmbkdwm` on 21 Nov and its read-only verifier passed 9/9; production is
unchanged. Item 21 still needs the dev application UI deployment plus physical credential and access
verification before production rollout. The scoped name-sync trial and remaining hardware cases are
also still open.

## eSSL X990 T&A expiry (14 Nov 2026)

- Production serial `CUB7254300216` is explicitly stored as model `eSSL X990`; the serial prefix is not a model signal.
- Physical inspection proved that `Expires=1` with `StartDatetime`/`EndDatetime` changes the X990 user from expiry rule `None` to `Expired Date`. Test users 9902 (`DATA UPDATE USERINFO`) and 9905 (`DATA USER`) both worked; 9902 is the smaller selected form.
- Migration 0166 stores the model separately from a verified command profile. This X990 uses `tna_expires_v1`; future devices start with no profile until confirmed, and another proven model can reuse a profile without relying on its serial. AI Face Orcus remains on AC Push and keeps its existing sparse `DATA UPDATE user Pin=… StartTime=… EndTime=…` command unchanged.
- The X990 validity update is sparse: it changes only expiry mode and dates, preserving the saved fingerprint and other user fields. New X990 users receive the same expiry fields in their creation row.
- Migration 0167 moves the new-user rewrite into the insert guard, closing the race where a fast device could collect the old zero-date row before reconciliation. It also repaired production member `TA99999B` with a sparse `Expires=1` update; the device acknowledged it without re-enrolling the fingerprint.
- Migration 0168 adds device-neutral access schedules to plan groups. Existing groups default to unrestricted; an owner may instead define weekly entry windows plus early/late allowances. The canonical decision is OR-based across active memberships, so an unrestricted General Gym term still admits a member outside their Zumba/PT window. This migration deliberately sends no device command: X990 `Grp=100` storage was observed, but enforcement and credential preservation remain a physical acceptance test before any model profile can activate blocking.

Optional premium module: eSSL enrollment-ID mapping, member attendance, an
activation workflow, and the groundwork for eSSL sync. Built 2026-10-11.

## Historical dev-work snapshot — 2026-10-28

- **Enroll screen (28 Oct, code-only):** Add Member no longer chooses or starts device enrollment. Its success screen has an **Enroll user** button (only when a membership was sold) that opens `/dashboard/members/[id]/enroll`. Edit member now has a single Device enrollment link to the same screen. The screen first lists face, fingerprint and RFID card with what the device already holds (and a Re-enroll choice for those), then follows each chosen method live; **Skip for now** withdraws requests the device has not collected and a scan already under way cannot be cancelled. No “Continue in background” by decision: leaving the page changes nothing on the device, and no completion notification exists. Shared live logic is `use-member-enrollment.ts` (also used by the profile panel); rules are in `enrollment-flow.ts` (`npm run test:enrollment-flow`, 12 checks). Verified with tsc, eslint and a fake-data preview at 1100px and 375px; **not** yet run against a real signed-in session or the terminal.

- **Name sync (28 Oct, migration `0149`, applied to dev, gate CLOSED):** a member’s name now travels on the same sparse `DATA UPDATE user Pin=…` command as their dates (`app.biometric_validity_text(pin,start,end,name)`), and an edit to the name in MyFitDesk queues that update (trigger `biometric_member_name_sync`). It is off until opened: `biometric_devices.name_update_verified_at/firmware` (device-wide, exact firmware) or a 60-minute one-member trial in `app.biometric_name_trials` (`supabase/apply/0149_arm_name_trial.sql`). Name is cleaned like creation (A-Z 0-9 space . ’ -, 24 chars); a name with nothing usable is never sent. Changing a name bumps the same revision counter the dates use, so queueing, offline coalescing (latest name wins), retry and confirmation reuse the date path; `confirmed_name` is recorded when the device acknowledges. Verified on dev: `0149_verify.sql` 16/16 and a rolled-back behaviour run (gate closed queues nothing; trial queues one update with `Name=`; a second rename updates the same command; success records `confirmed_name`; settled re-evaluation and an unusable name queue nothing). **Not yet proven on the device:** that adding `Name=` to an existing user keeps face and fingerprint. Run the trial on the test member, then `0149_open_dev_name_sync.sql` only if both still verify. Phone and photo remain unsynced by design.

The owner’s 35-item physical acceptance checklist is tracked in [docs/smart-access-acceptance-checklist.md](docs/smart-access-acceptance-checklist.md). At this 28 Oct snapshot only items 1, 2 and 15 were called out here; the checklist itself, including later owner confirmations, is authoritative for current acceptance status.

- On 28 October the renewal form gained a read-only inventory warm-up for the member's enabled, present device links. For owners it requests a counted user read when the last one is over three minutes old; for staff, whose RLS policy does not expose device timestamps, the existing branch-checked preparation RPC starts a read once inventory is stale. The form checks every minute while open. Dispatch still requires its five-minute counted inventory and exact device/PIN identity. An invalidated or failed read still falls back to the existing read-before-write path. This is code-only; it has not yet been measured on another terminal renewal.
- The GS80037A expired renewal confirmed the new 28 Oct–27 Nov dates 3.726 seconds after membership creation. The PIN 149 early renewal confirmed the continuous 26 Oct–28 Nov dates in 7.287 seconds; its queued date command waited for a user inventory read from 07:40:59.804 to 07:41:02.875 IST, then sent at 07:41:04.096. This motivates the warm-up. The logs did not establish whether the direct signed wake-up fired. Recheck queue, send, device acknowledgment and confirmation timestamps in the next trial; record the terminal's displayed dates and a verification attempt separately. There is no connected lock, so neither trial proves unlocking.

### 27 October 2026: dev delivery and remaining acceptance

- The owner’s physical acceptance list has 35 cases in `docs/smart-access-acceptance-checklist.md`. Do not mark Smart Access ready from code checks or SQL verification alone. On 28 October the owner observed both duplicate face and duplicate finger refused during MyFitDesk remote enrollment on the dev terminal; fingerprint command `GS97864A` returned code `5`, failed, with no hand-back. Item 15 is closed for this exact device and firmware. An earlier cross-user fingerprint acceptance remains historical evidence; the app itself has no one-to-many matcher, so do not generalize this result to other devices, firmware or enrollment paths.
- `0146` is applied on dev and its verification passed 5/5 on 27 October. PIN 148's scoped date command succeeded, User Mgt showed 26 Oct–27 Nov 2026, and its face still verified. GS96938A's scoped date command succeeded and its face/fingerprint verified before and after. The owner directed enabling general date sync on this exact dev firmware while deferring card/password tests. `0146_enable_dev_firmware_date_sync.sql` opened that gate and reconciled all linked members; `0146_verify_dev_firmware_date_sync.sql` passed 5/5 after device acknowledgments. Production and other firmware remain gated.
- `0147` is applied to dev. Its exact-device fingerprint pause passed 5/5 verification and a queue rejection probe on 27 October. On 28 October the owner asked to reopen MyFitDesk remote fingerprint enrollment for testing. `supabase/apply/0147_resume_dev_fingerprint_enrollment.sql` cleared the pause only on active device `NYU7252101091`, firmware `ZAM70-NF24HA-Ver3.3.11`; the post-change device, guard and empty-queue checks passed 3/3. The owner's remote duplicate test then failed safely with code `5` before hand-back. The dev device remains unpaused for testing; the earlier successful cross-user duplicate needs separate root-cause investigation.
- `0148` is applied to dev and verified 6/6. It prepares a one-use exception for an already-saved fingerprint on GS96938A while a device is paused. No exception was armed; while this test device is unpaused, the exception is unnecessary.
- On 28 October the owner tried to enroll an existing face for a second member and the terminal displayed "duplicated face" without enrolling it. This passes the face duplicate-refusal subcheck. Record the original face's continued verification and the second PIN's absence of a saved face to finish that acceptance evidence.
- No test user with a saved RFID card and password is available on this terminal. Those preservation checks and physical door unlocking remain open acceptance items, even though automatic date sync is operational on this exact dev firmware.
- Commit `89ab3e9` pushed the signed, direct relay wake-up for idle enrollments to `dev`. Worker version `0b0926a5-aea3-437d-93d6-294997e57d30` was deployed to `push.myfitdesk.app` on 27 October from a clean temporary Wrangler install. All 46 focused relay checks passed and an unsigned signal request returned 404. The owner reported the next idle PIN 148 face enrollment prompted immediately; its command went from queued to sent in 2.7 seconds and succeeded. A measured button-to-prompt time and the deferred fingerprint timing run are still pending.

- `0140`, `0141`, and `0143`–`0145` were applied to dev `pgedlnxuuelmtpmbkdwm` on 27 October. The relay parser fix was deployed as Worker version `1a9eb568-6e38-4642-81a6-2700e07f3165`, followed by the signed wake-up version above. PIN 149 fingerprint enrolled, appeared on the device, and verified. Its later re-enrollment received a device save acknowledgment; the repeat verification result still needs owner confirmation. No lock is connected to this test terminal, so physical door unlocking remains untested.
- `0140` gives active face/fingerprint scans a two-minute visible deadline and a retry path. The button acknowledges a committed command without waiting for a full five-query panel refresh. Attendance refreshes from RLS-scoped insert notifications, with a 30-second visible-page fallback; neither calls the eSSL Worker. `0140` adds the attendance table to the Realtime publication and a scoped retry RPC. It does not change the relay's idle hold or poll rate.
- `0141` prepares remote RFID registration on AC Push via `ENROLL_INFO TYPE=0 ... MODE=1`, using the existing inventory guard, device-specific identity and command queue. Card numbers and registration payloads stay out of application logs and storage. A successful command response marks the card as device-reported; physical door acceptance must be tested with a real card before calling it proven. Only AC Push is supported by this implementation.
- On 27 Oct 2026, GS96938A exposed an Add Member ordering bug: device enrollment was queued before the membership sale, so the initial device user row was built without the member's 27 Oct–27 Nov window. User Mgt showed 27 Oct for both dates and the terminal reported "Expired user" while moving from face to fingerprint. The fix, now pushed to `dev`, queues device enrollment only after a successful membership sale. The later scoped date command succeeded; the owner saw 27 Nov and both face and fingerprint verified afterward.
- The subscription trigger queues membership date changes and the device claim recalculates them before sending. The exact dev firmware gate was enabled after scoped physical tests and the owner's direction to defer card/password acceptance. The queued GS64676A and GS88823A renewal updates succeeded (`Return=0`), and every present linked member's confirmed window now matches the current MyFitDesk membership window. Future date edits still need a focused owner test before the checklist is marked complete.
- The Add Member choices and live device-enrollment rows now follow the owner's minimal reference layout. Face, fingerprint and RFID card remain available; offline, timeout and retry states stay visible. The app changes are pushed to `dev`; their live deployment and physical behavior need separate confirmation.
- Cloudflare `myfitdesk-essl-relay` dashboard (IST): 25 Oct **672** invocations; 26 Oct **about 8.87k**; 27 Oct **366 through 10:15**. The relay had zero Worker errors in the viewed 24-hour overview; the dashboard displayed 444 ms wall time. Most idle check-ins are held and answered at the relay; removing the hold would increase calls. A first-time member still needs sequential user creation and authorization before a scan prompt, so an instantaneous physical prompt cannot be guaranteed on this device protocol.
- **Vercel CPU, 28 Oct:** myfitdesk invocations rose from ~3k/day to 11.4k (26 Oct), 8.3k (27 Oct) and 15.3k (28 Oct, to 21:15 IST). About 93% were `GET /iclock/ping.aspx`: in AC Push mode the device pings roughly every 3 s, and the relay forwarded every ping (each costs an invocation, an HMAC check and an `accept_biometric_relay_request` write) although the app only answers "OK". The relay now answers pings itself when the front desk is on (`FRONT_DESK=off` still forwards them); the once-a-minute `getrequest` heartbeat still reaches the app. Deployed 28 Oct as Worker version `9b4a1810-e015-4998-b242-b9e75be16721`; in the next 90 s Vercel saw zero pings and one heartbeat `getrequest` (200).
- Read-only dev database check: device `NYU7252101091` was online at 10:10 IST on 27 Oct. PIN 148 face events on 26 Oct reached the database about 1–7 seconds after their device timestamp; the open attendance calendar did not refetch them. The UI refresh in `0140` addresses that stale view.
- **Command timings, 28 Oct (dev).** A single command for a member already on the device is sent 1.2-2 s after the click, so the wake-up signal works. A new member needs three round trips (`upsert_user` about 2 s, `authorize_user` about 4-5 s, then the scan about 6-11 s after the click); each trip is the device running a command, pausing `RequestDelay` (2 s) and checking in again. A renewal usually needs a fresh user-list read first (the read-before-write guard accepts a read up to 5 minutes old), so dates go out 2-8 s after the payment. A first fingerprint sent right after a new user was created often came back `-12` (busy) and failed; **0151** re-asks it automatically at the next check-in, up to 4 tries, as face already did. One date update (17:36 IST) waited 157 s with no command activity in between; the data shows no check-in reached the app in that window, cause not proven. The name gate is still closed on this device (`name_update_verified_at` null), so renamed members do not change on the device until the 0149 acceptance trial passes.
- **Combined reply for new members (0152), built, not yet tried on the device.** When the claimed command is a trial member's `upsert_user`, their queued `authorize_user` and one scan go in the same reply as extra `C:<id>:` lines, so the scan should prompt about 1-2 s after the click instead of 6-11 s. Off everywhere until `supabase/apply/0152_arm_batch_trial.sql` arms one member for 60 minutes; read the outcome with `0152_trial_result.sql`. If the device runs only line 1, the unanswered lines return to the normal queue after 20 s and the trial is marked `ignored`; if user creation failed they are cancelled. Rolled-back tests on dev passed all four cases (no trial, combined, ignored, create failed). Accept it for this firmware only after the trial passes (user appears, scan verifies, door permission works), by setting `batch_commands_firmware`/`batch_commands_verified_at` on the device.
- Read-only dev check on 27 Oct: the subscription renewal trigger, contiguous date-window function and reconciliation function exist. After the exact-firmware gate was opened, all current device validity revisions were confirmed and `0146_verify_dev_firmware_date_sync.sql` passed 5/5. Card/password and connected-lock tests are still pending.


### Priority checklist

“Completed” below means implementation is complete. Combined landing checks and
full hardware acceptance testing remain a separate stage after the priority fixes.

| Priority | Implementation | Acceptance testing |
| --- | --- | --- |
| 1. Secure device-facing traffic | Completed — 0133, dev app and relay deployed | Pending; basic signed/unsigned/replay checks passed |
| 2. Device-specific PIN ownership and credential state | Completed — 0134 on dev; app changes pushed to dev | Pending |
| 3. Complete read-before-write and inventory guards | Completed — 0135 on dev; receiver changes pushed to dev | Pending |
| 4. Confirm installation and recover enrollment/replacement attempts | Completed — 0136 on dev; app and relay deployed | Pending |
| 5. Membership validity coverage and reconciliation | Completed — 0137 on dev; exact dev firmware date dispatch enabled | Pending; terminal checks for future edits/renewals and card/password preservation |
| 6. Safe deletion and branch/device lifecycle | Implementation completed — 0138 applied to dev; app pushed and Ready | Pending; physical removal gated on scope/preservation checks |

**Priority 2 (0134):** `biometric_device_enrollments` binds a person to one device/PIN
and carries the face/fingerprint/card states for that device. The preferred gym ID
is retained internally for compatibility and is never used to infer another device's
owner. Known collisions receive another free device PIN when MyFitDesk creates a
user. Existing physical IDs require explicit device-specific linking.

Commands snapshot that identity; attendance resolves `(device, PIN)` and records
the originating device/branch. Archive has no all-branch-devices fallback. Unlinking
disables attribution and pending writes without erasing biometrics; device unlink
or serial replacement cancels stale work and clears cached inventory. Confirmed
identity rows cannot be reassigned to a different person, including after unlink.

Legacy backfill is conservative: only one current registered device holding the PIN,
the matching branch/person, and no conflicting device-command history. Ambiguous
rows stay unresolved and require confirmation. Existing attendance is not rewritten.
Member/owner linking screens and staff linking now choose the actual device. The
old editable gym-wide member PIN input is replaced by the device-specific controls.

Lightweight implementation checks: TypeScript, targeted lint, rollback SQL compilation,
12 schema checks and seven isolated Postgres identity invariants. These are not the
full device workflow tests. Read-before-write completeness, verified template presence,
delete count guards and validity recovery remain in the later priorities above.

**Priority 3 (0135):** applied to dev on 2026-10-26; 12/12 structural checks
passed. Device IDs are staged against the current sent read command. Only a complete,
uniquely counted list is promoted atomically. AC reads use the returned row count;
T&A reads require a fresh INFO user count. Partial uploads, persistence errors and
mismatched command replies cannot establish readiness. Upload persistence errors
return 503 so the device can retry. No biometric templates enter the inventory.

A verified inventory is required both when requesting writes and when dispatching
queued writes, including for existing members. A fresh read is requested after five
minutes, reconnect, registration changes or observed user mutations. Reserved PINs
that appear unexpectedly are quarantined before any write. A short, identity-bound
exception lets a pre-verified create finish its own authorization/capture sequence.
Concurrent polls cannot claim two commands for the same device.

Lightweight checks: TypeScript and targeted lint passed, eight isolated Postgres
inventory invariants passed, and 76 receiver checks passed. Full landing and hardware
acceptance remain pending; applying this migration did not initiate an enrollment
or deletion. Priority 4 is next: distinguish capture from verified installation and
recover failed/replacement attempts without losing an existing credential.

**Priority 4 (0136):** applied to dev on 2026-10-26; 11/11 structural checks
passed. AC face capture success now stays pending until the device reports success
for a unique, tracked template-installation command. The relay forwards that result
and rechecks the current attempt before releasing the template from memory. A
cancelled/unlinked/archived attempt cannot authorize a held installation. Missing
results and lost in-memory handbacks become retryable failures. A failed replacement
keeps the last confirmed installation date, without asserting that the physical
credential still works; check that during acceptance.

Historical AC capture-only enrollment dates are retained as reported metadata and
shown as unverified. Applying 0136 does not alter physical device credentials, back
up templates, or initiate enrollment/deletion. Replacing a device still requires
fresh enrollment or its supported vendor transfer; MyFitDesk has no template backup.
The AC fingerprint capability remains a separate pending hardware/product check.
Six isolated Postgres installation invariants, nine security checks, 43 relay checks,
TypeScript, targeted lint and the enrollment-panel checks passed. These do not
replace physical acceptance tests. Priority 5 is now in progress.

**Priority 5 (0137):** applied to dev on 2026-10-26; 14/14 structural checks
passed. The active or next contiguous membership interval is sent, never min/max
across a gap. Only active, non-deleted terms grant access; dates are inclusive and
use IST without grace. A future interval cannot open the intervening gap. Poll-time
reconciliation moves to the next interval after the earlier one ends; if the device
is offline, it remains restricted until its dates can be updated.

Every confirmed local member/device mapping is covered, including manually linked
IDs. Desired and device-confirmed revisions are separate, so an older acknowledgement
cannot mark newer dates synced. Subscription/link triggers plus bounded poll-time
reconciliation repair missed updates; the chosen write is refreshed before dispatch.
Member enrollment panels show pending access and offer scoped **Sync door access**.

Existing-user updates contain only PIN and start/end dates. They do not send blank
card/password fields or replace name/group/privilege. The migration defaults to
gated dispatch. On 27 October the owner directed opening the gate for the exact
dev firmware after face/fingerprint preservation trials, while deferring the
card/password checks. The scoped dev enablement and backfill passed 5/5 checks;
other firmware and production remain gated. Card/password preservation still
needs an isolated test user with saved credentials before product acceptance.
If sparse updates do not preserve omitted fields on that test, close the gate
and implement a supported preservation method. A firmware change automatically
makes the stored capability inapplicable. New-user
creation remains separate and includes restrictive membership dates from the outset;
an existing user cannot be overwritten by the full creation row.

Nine isolated Postgres validity invariants, TypeScript, targeted lint and panel
checks passed. Full date/freeze/renewal and credential-preservation hardware tests
remain pending. Dev relay version for priority 4:
`f94c2f0c-43eb-4ebe-a28e-294a39e0b959`; matching dev app was Ready.

**Priority 6 (0138):** applied to dev on 2026-10-26; 14/14 structural checks
passed. Physical `delete_user` and `delete_authorization` dispatch require an
explicit acceptance record for the device's exact firmware. The migration does not
enable either capability. Before a removal, the device must have a fresh, complete,
counted inventory; the command must target the confirmed device/PIN identity and
match the fixed command text. For `delete_user`, the service privately records the
full before set and the expected set with only the target removed. Sending that
command invalidates the inventory. No subsequent mutation is dispatched until a
complete post-removal read proves the user-list result, including when the
acknowledgement is lost. An unexpected change quarantines writes on that device
without stopping other devices or gyms. A `delete_authorization` leaves the user
row in place; its permission effect requires a physical door-access check.

Archive cleanup uses confirmed device identities with bounded retries and no
branch-wide fallback. A restored member can reuse their reserved PIN after a
complete read proves it absent; explicit unlink, branch move and device replacement
do not silently restore a mapping. Moving a member to another branch cancels old
work and queues only a scoped door-permission revocation. Changing a device's
branch, serial or status cancels work, clears readiness and disables old mappings.
Cross-gym reassignment with retained identities is rejected.

**Acceptance remains pending.** On an isolated device user, record the full user
inventory and another person's working face, fingerprint and card before each
removal. Remove only the test PIN, read back the complete counted inventory, and
prove the other person's record and all three credentials still work. Repeat for
door authorization revocation, identical PINs on two devices, a separate gym, a
lost result/reconnect and a failed removal. The user-list comparison proves IDs;
it cannot prove that other biometric templates survived. Enable
`scoped_removal_firmware` and `scoped_removal_verified_at` only after this physical
preservation check passes for the exact firmware. If scope or preservation fails,
leave the gate closed and quarantine the affected device for review. Physical
contents and permissions also need review before activating a moved or replacement
device. Staff offboarding and unmanaged device users are separate open cases.

Ten isolated Postgres removal invariants, TypeScript and targeted lint passed.
These checks do not replace the hardware acceptance stage.

**Dev landing check, 2026-10-26:** commit `3c25d8a` reached `origin/dev`;
its Vercel commit status succeeded, and `dev.myfitdesk.app` resolved to a Ready
deployment created at 14:50 IST. The relay remained on version
`f94c2f0c-43eb-4ebe-a28e-294a39e0b959`. Dev Supabase
`pgedlnxuuelmtpmbkdwm` passed the combined 0133–0138 read-only structural check
(70/70). At 14:54 IST a read-only device inventory completed with 7 expected,
7 received and 7 distinct persisted IDs. This confirms the count and persistence
path for that read, not credential preservation or physical access. Four validity
updates were queued; both exact-firmware capability gates remained closed. One of
the seven device IDs had an active confirmed MyFitDesk mapping; six had no mapping.
Review those six physical users and their local permissions before treating the
unknown-person denial workflow as accepted. No ID or credential was altered by
this inventory read.

**Acceptance progress, 2026-10-26:** the current `dev` commit passed Vercel's
deployment status and the canonical dev alias was Ready. The combined dev schema
check passed 70/70 again. Focused software checks passed: seven device-identity,
eight inventory, six installation, nine validity, ten removal, nine receiver
security, 43 relay and 14 enrollment-panel checks. An unsigned request to the
canonical dev receiver returned 403, as did a request from this computer's
non-allowlisted network address to the relay. Neither request reached the device
queue. The live counted inventory
above is the only device interaction in this acceptance run. Face/fingerprint
presentation, door grants and denials, card/password preservation, scoped deletion
and offline recovery require an isolated test setup and an operator at the device;
none is marked accepted from these software checks. Existing-user date writes and
physical removals remain gated. AC remote fingerprint enrollment is still refused
by the current command builder; the earlier device probe established a candidate
`ENROLL_BIO TYPE=1`/`templatev10` path, but the application and relay do not yet
complete that path. Its hardware workflow remains pending.

**Dev device reset and fresh test baseline, 2026-10-26:** the owner requested
clearing only the users on device `NYU7252101091`, leaving MyFitDesk member
records and device/cloud settings intact. A counted pre-clear read found seven
PINs: `145`, `9989`, `99000001`, `ZZ12A`, `ZZ123A`, `ZZ1234A`, and `ZZ84748A`.
The owner cleared them from the device's User Mgt menu; a counted read then
confirmed 0/0 users. That removed the previously enrolled face/fingerprint
templates. The read disabled the stale PIN 145 device mapping and left no queued
or sent writes. Do not treat the old face or fingerprint checks as preserved
credential evidence.

Dev members `Smart Access Test 146` and `Smart Access Test 147` were created in
the device's branch, with no phone/email and zero-price test memberships from
2026-10-26 through 2026-11-02. Their PINs 146 and 147 were reserved in the
historical ledger; PINs 100–145 had already been recorded and were not reused.
For each new PIN, the AC user creation and door authorization returned 0, and a
separate complete inventory read proved the row exists. The final read was 2/2,
exactly `{146,147}`. Physical fingerprint enrollment and door presentation are
pending. Both exact-firmware capability gates remain closed; the fresh-user
creation path does not establish sparse-update preservation or scoped removal.

**App-created member acceptance, 2026-10-26:** the owner asked that subsequent
members be created through `dev.myfitdesk.app`, not by direct database writes.
Using the Add Member screen, `Smart Access Test 148` and `149` were created on
the seven-day dev test plan (26 Oct–1 Nov). The form requires a positive payment;
each used a ₹1 test joining fee recorded as cash in dev. Member 148 requested
face enrollment in the form. The app allocated PIN 148; device creation,
authorization, capture and template installation all returned success. The
owner presented their face and confirmed that PIN 148 verified on the device. A
later clarification established that no door lock is connected to this test
terminal, so the physical unlock was not observed. The
prompt appeared after about five seconds. Member 149 requested fingerprint
enrollment through the form, but the AC command builder refused it and sent
no fingerprint command; 149 has no device PIN yet. The earlier 146/147 direct
database setup is only a device baseline and does not prove the app flow.

**AC remote fingerprint fix (0139):** `ENROLL_BIO TYPE=1` now queues for AC
devices, and a matching, signed `BioData` capture is returned as
`DATA UPDATE templatev10` with an acknowledged installation result. The
template is held only in relay memory, never in the database or app logs.
The new hand-back checks device, PIN, type and finger number against the
outstanding command; lost acknowledgements fail safely. Applied to dev on
2026-10-26; `supabase/apply/0139_verify.sql` passed 6/6. Physical fingerprint
acceptance and app/relay rollout must still be recorded before calling it
working on the device. Production remains pending. The date-update and scoped
removal capability gates remain closed.

### Owner's implementation and acceptance sequence (confirmed 2026-10-26)

Finish the priority fixes in order before starting the combined testing activities.
During implementation keep verification lightweight; defer hardware enrollment,
access-control and deletion acceptance runs until the priority fixes are ready.
The acceptance stage must first confirm that the intended changes have landed in
the dev branch, dev app, relay and dev Supabase, with matching versions and schema.
Production remains a later checkpoint.

Then verify these complete workflows against the device, using clearly identified
test users and preserving existing members and their credentials:

1. Register a member remotely from MyFitDesk and confirm the intended person exists
   on the intended gym/branch device.
2. Enroll face and fingerprint remotely; confirm the credentials actually work on
   the device and that MyFitDesk reports the correct device-specific outcome.
3. Deny an unknown/unauthorized person and a member whose membership has expired.
4. Extend/renew a membership and verify that the device receives the new expiry
   dates and restores access for the correct member.
5. Freeze a member and verify entry is restricted at the door; unfreeze and confirm
   the intended membership dates/access are restored.
6. Delete/archive a member and confirm only that member's intended device records
   and credentials are removed.
7. For every create, update, replacement, restriction and deletion, verify that
   other members' records, faces and fingerprints are preserved. Include two
   devices reusing the same PIN and a separate gym; neither may be affected by
   an operation targeting the test member.

Record expected versus actual results, device readback and failures for each
workflow. Do not treat command acknowledgement alone as proof. Include offline
reconnect and date-boundary cases in this acceptance stage, after the priority
implementation work is complete.

The dev audit is `docs/smart-access-dev-audit-2026-10-26.md`. It supersedes the older
open-work lists where later implementation exists: 0121–0132 are present on dev;
AC commands and subscription-driven membership dates are implemented. Production
rollout is deferred until development and dev acceptance tests are complete.

**Priority 1 — device-facing security (0133):** applied to dev on 2026-10-26,
verified 7/7 PASS. The app is deployed on `dev.myfitdesk.app` and the relay is
deployed at `push.myfitdesk.app` (Worker version `38e2f8e4-9789-4c62-a9cc-eeaecbce2a39`).
The real device was online after deployment (11:35:31 IST check-in), with signed
traffic admitted by dev. Its pending user-list read completed at 11:31:29 IST.
The allow-list is pinned to the device's observed IPv6 address, stored only in
the relay secret; this computer's public IPv4 is not allowed for that serial.
- The relay requires an exact serial/public-IP pair in `DEVICE_NETWORK_ALLOWLIST`
  (a JSON secret), rejects Worker subrequests and applies a per-serial edge rate limit.
  Unknown devices do not allocate Durable Objects or reach the app. IP changes must
  be approved and updated; addresses are never learned from incoming traffic.
- Every forwarded request is HMAC-signed with the dedicated `ESSL_RELAY_SECRET`.
  The signature binds method, full path/query, body digest, timestamp, nonce and
  hand-back PIN. The app rejects unsigned/stale/modified requests before creating
  its service client. Missing configuration fails closed.
- Migration `0133_secure_essl_relay.sql` stores short-lived nonces in a private
  RLS-protected `app` table. A service-only RPC rejects replay, inactive/unlinked
  devices, and more than 240 forwarded requests per device per minute. Nonces are
  pruned after five minutes. No secret, photo or template is stored there.
- A captured face is handed back only after the app authorizes the exact recent
  sent/succeeded face-enrollment command for that device, PIN and current member.
  Authorization is single-use. No authorization or an app outage means no template
  write. The avatar hook also checks the originating device.
- The device network rule is **network admission, not cryptographic device identity**.
  This firmware has no demonstrated per-device secret transport and does not verify
  the server certificate. Devices behind the same trusted public IP are not isolated
  cryptographically. A stronger device identity needs a supported firmware mechanism
  or a trusted local gateway/VPN. The HMAC authenticates the relay-to-app leg.
- Priority 2 (device-specific member/PIN identity) and priority 4 (confirmed template
  installation before “Enrolled”) remain open. Single-use hand-back authorization
  does not prove the device installed the credential.

Verification: 221 focused local checks passed (97 enrollment DB, 74 receiver,
8 gateway/security, 42 relay); TypeScript, targeted lint, the Worker bundle and
the dev deployment passed. Live: unsigned app request 403, signed registry request
200, replay 403, hand-back without a matching enrollment 403, and relay access
from the computer's non-device address 403. The registry check does not claim a
device command or manufacture a check-in. No face enrollment/deletion was started
by this task. A positive capture/install hardware run through the new authorization
gate remains part of the enrollment-confirmation checkpoint. Database security
advisors were inspected; their existing project-wide warnings are outside this
change, with none referencing 0133's new objects.

Deploy order: apply 0133 to **dev** and run `supabase/apply/0133_verify.sql`; provision
the same new HMAC key in the dev app and relay; set the relay's network allow-list;
deploy the app on `dev`, then the relay. Reconnect the test device and verify fresh
dev check-ins plus rejection of unsigned requests. These settings must stay dev-only.
Never roll back by reopening unsigned `/iclock`; keep requests rejected while fixing
configuration, or deploy the app and relay together with a retained valid key.

Connection: on the test device set **Domain Name ON**, server `push.myfitdesk.app`.
`192.168.29.53` is the laptop address and only applies while a deliberate local test
listener is running. The relay provides the logs and dev database evidence for
end-to-end checks without routing through that laptop.

- Gym side (this repo): migration `0113_smart_access.sql`, `src/features/smart-access/`,
  `/dashboard/smart-access`, Add/Edit Member, Member Details, `/api/webhooks/essl`,
  `/api/integrations/essl/sync{,/member,/status}`.
- Platform-admin side (AdminMyFitdesk): migration `1032_smart_access_admin.sql`,
  `/admin/smart-access`. It depends on 0113 and must be applied after it.
- **Audit results (2026-10-25):** open P0/P1 defects for other sessions to take up are in "Audit findings, 2026-10-25"
  below; the full report is `docs/biometric-integration-audit.md`. Read it before changing enrollment, delete or attendance code.
- **Continuing the live device integration?** Start at "Live eSSL integration:
  start here" further down. It covers what's built, the test device's state,
  the owner's decisions and the phased plan.

## The two concepts, never merged

| | Meaning | Source |
| --- | --- | --- |
| **Entitled** | The gym's current package includes Smart Access and its paid period plus grace hasn't run out | `app.smart_access_entitled(org)`: `platform_packages.includes_smart_access` + `organization_subscriptions` dates, derived at read time |
| **Active** | Entitled **and** the integration is enabled by a platform admin **and** `configuration_status = 'verified'` | `app.smart_access_active(org)` |

A trial gym (no package) is never entitled. Approval and enabling both
re-check entitlement, so an admin can't approve their way around the package.

What each state shows:

| State | Gym sees |
| --- | --- |
| Regular | Nothing changes. Settings → Connections lists "Smart Access", which leads to a request page |
| Requested / approved / configuring | `/dashboard/smart-access` with the activation stepper. No enrollment fields, no attendance, no sync |
| Active | eSSL Enrollment ID on Add Member and Edit Member, the Attendance section on Member Details, connection status and recent syncs on the Smart Access page |
| Downgraded / suspended | Back to Regular screens. Rows are kept and come back on re-upgrade |

Every gate is enforced server-side: RLS gates enrollment and attendance
reads on `smart_access_active()`; the server actions and API routes re-check
it; the UI only follows.

## Tables (0113)

| Table | Purpose | Client access |
| --- | --- | --- |
| `biometric_integrations` | One per gym per provider: status, enabled, `last_successful_sync_at` (data complete up to), `last_event_received_at`, `activated_at` | read: any member of the gym. Writes: platform-admin functions only |
| `biometric_integration_credentials` | SHA-256 of the connector's ingest token + 4-char hint | none (service role only) |
| `biometric_tracking_periods` | When tracking was actually running; opened/closed by trigger on enabled+verified | read: gym members |
| `smart_access_requests` | Owner requests; one live (pending or approved) per gym | read: owner. Writes: `request_smart_access` / `cancel_smart_access_request` only |
| `member_biometric_enrollments` | member ↔ eSSL enrollment ID, per integration | read/write: owner+staff (trainer read-only), active gyms, branch-scoped through `members` RLS |
| `member_attendance_events` | Genuine punches, member fixed at receipt time | read: active gyms, branch-scoped. Writes: `ingest_biometric_attendance` (service role) |
| `biometric_sync_jobs` (+ `_items`) | Every ingest batch / future sync, with per-record failures | read: owner |

Integrity guarantees: composite FKs `(member_id, organization_id)` and
`(integration_id, organization_id)` make a cross-gym link impossible; enrollment
ID is unique per integration (the same ID in two gyms is fine); a trigger stops a
mapping from being moved to another member or gym; attendance is deduplicated by
`(integration_id, external_event_id)` and by `(integration_id, enrollment_id,
device_id, timestamp)`. Audit triggers write enrollment, request and integration
changes to the gym's `audit_log` (Activity screen); admin actions also go to
`admin_audit_log`.

**Don't store raw biometric data.** Only the device's enrollment ID is kept,
never a face image or a fingerprint template. The one planned exception is
Phase 4's encrypted template backup. It applies only to gyms whose owner opted
in, and is used only to restore their devices; see "Live eSSL integration:
start here". Until Phase 4 ships, this rule holds without exception, and
biometric lines must be dropped by content (see "Device commands").

## Flows

- **Add Member:** with an enrollment ID, `createMember` calls
  `create_member_with_biometric_enrollment` (SECURITY INVOKER, member + mapping in
  one transaction; a duplicate ID rolls back the member too). Without one, the
  original insert runs unchanged. Android posts no ID, so it always takes the
  original path.
- **Edit Member:** a separate "eSSL Enrollment ID" sub-form with its own Save, and
  Unlink behind a confirmation. Unlinking removes the MyFitDesk mapping only; it
  never removes the person from the device. `updateMember` is untouched.
- **Activation:** owner requests (optional note) → admin approves or rejects
  (rejection reason is shown to the owner; admin notes are never shown) → approval
  creates a disabled `pending_setup` integration → admin sets configuring /
  connected / verified, issues the connector token, and enables. The stepper
  (`features/smart-access/activation.ts`) reads only this state and never shows
  "Activated" early.

## Attendance rules (`attendance-calendar.ts`, tested)

A day is classified in this order:

1. **future:** after today in the gym's timezone.
2. **not applicable:** no valid term that day. Terms with status active/frozen/expired count; a currently frozen term stops counting from `frozen_at`; **cancelled and deleted terms never count**, because a cancellation has no recorded date and guessing one would invent absences. A real check-in on such a day is kept and flagged with a dot, but not counted.
3. **present:** at least one `check_in` or untyped punch. A check-out alone doesn't count; several check-ins are one day.
4. **today:** eligible, no check-in yet. Never absent before the day ends.
5. **unavailable:** the day isn't fully inside a tracking period, or the connector hasn't confirmed delivery up to the day's end (`last_successful_sync_at`). Never shown as absent.
6. **absent:** eligible, finished, fully tracked, no check-in.

Percentage = present ÷ (present + absent) × 100, to one decimal. It's blank when
that denominator is 0. Days are bucketed in the branch timezone. There is no
gym-closure/holiday data yet; when there is, those days belong in "not applicable".

## Downgrade and the door (decided)

MyFitDesk sends **no device commands** today, so downgrading changes nothing on
the device. It stays in its last state and keeps working on its own
("fail-static"). Server-side, attendance ingestion stops (the webhook answers
409) and premium reads disappear under RLS. Rows are never deleted. A **safe
shutdown** is an explicit admin action: set the integration to `suspended`
(always disables it and closes the tracking period). Re-upgrading brings the
same rows back without a resync. If live access sync is added later, decide
then whether a downgrade should push "allow all" or "block all" before
stopping, and never do it automatically from billing.

## Connector contract (`POST /api/webhooks/essl`)

```
Authorization: Bearer fdk_essl_<64 hex>     (issued once per gym in /admin/smart-access)
{ "covered_until": "2026-10-11T23:59:59+05:30",
  "events": [ { "enrollment_id": "1042", "timestamp": "2026-10-11T06:31:00+05:30",
                "type": "check_in" | "check_out" | "unknown",
                "device_id": "SN123", "external_id": "device-log-id" } ] }
```

- The gym is resolved **from the token**. Any organization id in the body is ignored.
- At most 1000 events per call, 120 calls a minute per integration. Timestamps must carry a UTC offset.
- `covered_until` means "everything up to here has been sent". It is capped at now() and only moves forward.
- Answers: 200 `{job_id, status, total, accepted, duplicates, failed}`; 401 (bad token); 409 (integration not enabled, or the gym isn't entitled); 400 (bad payload); 429 (rate limited).
- Replays are safe. Unknown enrollment IDs are recorded as failed job items and never guessed.

The connector itself, a small agent at the gym that reads the eSSL software or
device logs and posts this JSON, is **not built**. For devices with a Cloud
Server (ADMS) setting it may not be needed at all: see "Device push test" below.

## Sync endpoints (scaffolding)

`POST /api/integrations/essl/sync` and `/sync/member` check role (owner),
entitlement, activation and configuration, then compute an allow/block **plan**
from membership records (`sync-plan.ts`). The eSSL adapter
(`provider.ts`) has `liveAccessSync: false`, so they return **501** with the
plan and write no job. `GET /sync/status` returns connection state and recent
jobs. These sync endpoints never delete a device user; "block" means deny, never remove. (Archiving a member
is separate: migration 0130 queues a delete for them, see "Archive removes the member from the device".)

## Device push test (2026-10-21)

A real eSSL device was pointed at a logging server on a laptop to see what its
Cloud Server (ADMS) push actually sends. The eSSL Standalone SDK
(`zkemkeeper`, SDK 6.3.1.55) documents none of this: it is a Windows COM
library for a PC that connects *to* the device on port 4370. Push is a firmware
feature, configured on the device itself.

**Device:** serial `NYU7252101091`, firmware `ZAM70-NF24HA-Ver3.3.11`, push
version `2.4.1`, `DeviceType=att`, user agent `iClock Proxy/1.09`. Plain HTTP to
an IP address and port. Configured under COMM. → Cloud Server Setting: Server
mode ADMS, domain name off, proxy off. Physical T9 keypad, no touchscreen.

**How the device chooses where to call:** only a server address and port are
entered. The paths are fixed in firmware, and this firmware adds `.aspx`:

| Request | Meaning |
| --- | --- |
| `GET /iclock/cdata.aspx?SN=…&options=all&pushver=2.4.1&DeviceType=att` | handshake on connect |
| `GET /iclock/getrequest.aspx?SN=…` (first one carries `INFO=firmware,users,fp,attlogs,ip,…`) | polling for commands |
| `POST /iclock/cdata.aspx?SN=…&table=ATTLOG&Stamp=…` | attendance punches |
| `POST /iclock/cdata.aspx?SN=…&table=OPERLOG&OpStamp=…` | admin/menu activity on the device |

The serial number in `SN=` is the only identity the device sends. There is no
token, so a receiver must map serial → gym and refuse unknown serials.

**Attendance line** (one per punch, tab-separated, newline between lines):

```
9001  2026-10-21 18:37:21  255  15  0  0  0  0  0  0
PIN   local time, no zone  state verify  (work code and reserved fields)
```

- PIN is the enrollment ID, the same value `member_biometric_enrollments` stores.
- The time has no zone. It matched IST on this device; treat it as the gym's timezone.
- State `255` means no check-in/out key was chosen, so map it to `unknown`
  (which already counts as present). Verify `15` was a face match.
- There is no unique log id. The existing `(integration, enrollment_id,
  device_id, timestamp)` dedup key fits; use the serial as `device_id`.

**Behaviour observed:**
- A live punch arrived the same second it was made.
- Punches made while the device was offline (22 over 11 minutes) were stored and
  all delivered on reconnect.
- A face the device doesn't recognise ("Not registered") creates no record.
- Answering the handshake with a bare `OK` still let uploads through, but the
  device slowed its polling (2s → 20s) and stopped. Answering with the option
  block (`GET OPTION FROM: <SN>`, `Delay=10`, `Realtime=1`,
  `TransFlag=TransData AttLog OpLog`) kept polling steady. Reply `OK: <count>`
  to uploads and `OK` to polls.
- With `TransFlag` limited to attendance and operation logs, ordinary punches
  carry no face or photo data. Templates still arrive in two other ways; see
  "Biometric data the device sends anyway" below.

**Probe:** `npm run probe:essl-push` (`scripts/device-push-probe.mjs`) runs that
logging server on a laptop on the device's network. It never sends a command,
drops face/fingerprint/photo payloads, and handles both path forms. Windows
Firewall must allow inbound TCP on its port (8081 by default).

**HTTPS and domain names:** domain names work, HTTPS doesn't. With Domain Name
on, the device resolves the name, but it has no port or HTTPS setting and calls
plain HTTP on port 80. Measured with a listener on 80 and 443 behind
`192.168.29.53.nip.io`: every request arrived on 80, and nothing touched 443.
Vercel answers plain HTTP with a 308 to HTTPS, which the device doesn't follow,
so pointing it at `dev.myfitdesk.app` or `myfitdesk.app` reaches nothing. Vercel
doesn't log those redirects either. Devices therefore go through the relay below.

## ADMS receiver and relay (built, observation only)

- **Receiver:** `src/app/iclock/[...path]/route.ts` supplies the service-role
  database; the logic is `features/smart-access/adms-receiver.ts`, with the
  protocol in `adms-protocol.ts` and punch mapping in `adms-ingest.ts`
  (`npm run test:adms`, 26 checks, mutation-checked). It sends no commands. It
  is not in the proxy matcher and not wrapped in `withApiMonitoring`. Dev is
  behind Vercel Authentication, so it needs the protection-bypass header, which
  the relay adds. Since Phase 1 it **stores punches**; see "Phase 1 status".
- **Relay:** `workers/essl-relay/` (Cloudflare Worker, to be served at
  `push.myfitdesk.app`; `npm run test:essl-relay`). It takes the device's plain
  HTTP and forwards it unchanged over HTTPS to `UPSTREAM_ORIGIN`, then returns
  the reply. It does three things itself:
  - refuses non-`/iclock` paths, other methods, bad serials and bodies over 1 MB;
  - answers biometric uploads with `OK` without forwarding them;
  - answers 503 when the app is unreachable, errors or redirects, so the device
    keeps its punches and resends them later.
- **Relay deployment**, not yet done. DNS for `myfitdesk.app` is already on
  Cloudflare.
  1. From `workers/essl-relay`, run `npx wrangler login` and then
     `npx wrangler deploy`. The custom-domain route creates the DNS record.
  2. While the upstream is dev, also run
     `npx wrangler secret put VERCEL_PROTECTION_BYPASS`, using Vercel's
     "Protection Bypass for Automation" value.
  3. Make sure Cloudflare doesn't force HTTPS on `push.myfitdesk.app`. Check
     SSL/TLS → Edge Certificates → Always Use HTTPS. Verify with
     `curl -i http://push.myfitdesk.app/iclock/cdata?SN=TEST`, which must return
     200 with the option block, not a 301.
  4. Once `/iclock` is on `main`, switch `UPSTREAM_ORIGIN` to
     `https://www.myfitdesk.app` and delete the bypass secret.
- The gym-to-Cloudflare leg is unencrypted, which is all these devices support.
  It carries enrollment IDs and punch times, never names.

## Device commands (capability test, 2026-10-21)

These were tested on the same device from a laptop command server
(`getrequest` replies). Commands go out one per poll as `C:<id>:<command>\n`.
The device reports each result as `POST /iclock/devicecmd` with body
`ID=<id>&Return=<code>&CMD=<kind>`, where `0` means accepted.

| Purpose | Command that worked (tabs between fields) | Result |
| --- | --- | --- |
| Device capabilities | `INFO` | Returns counts and feature flags: `FaceFunOn=1` (visible light, type 9), `FingerFunOn=1`, card support, `UserCount`, `FaceCount`, `FPCount` |
| Read a user | `DATA QUERY USERINFO PIN=9001` | The device uploads a `USER PIN=… Name=… Grp=… TZ=… StartDatetime=… EndDatetime=…` line in an OPERLOG post |
| Add or update a user | `DATA UPDATE USERINFO PIN=9999	Name=MFD Test	Pri=0	Passwd=	Card=	Grp=1	TZ=0000000100000000	Verify=0	ViceCard=	StartDatetime=0	EndDatetime=0` | Works; appears in User Mgt |
| Enroll a face | `ENROLL_BIO TYPE=9	NO=0	PIN=9999	RETRY=3	OVERWRITE=1` | The device switches to its face-enroll screen. The result arrives when the person finishes (`Return=0` meant success) |
| Enroll a fingerprint | `ENROLL_FP PIN=9999	FID=0	RETRY=3	OVERWRITE=1` | Same as face |
| Delete one face | `DATA DELETE BIODATA Pin=9999	Type=9` | Face count 2 → 1, the other person still verified |
| Delete one fingerprint | `DATA DELETE FINGERTMP PIN=9999	FID=0` | Fingerprint count back to its earlier value |
| Card enroll | not tested (no card) | — |

**Traps found the hard way:**
- **`Return=0` doesn't prove the right thing happened.**
  `DATA DELETE BIODATA PIN=9999	Type=9` (upper-case `PIN`) also returned 0,
  but it deleted every face on the device (36 → 0). For biometric data this
  firmware wants `Pin=`. A condition it doesn't recognise is dropped, and the
  delete runs unconditionally. Every delete must read `INFO` counts before
  and after, stop if more than the expected one record went, and never be sent
  until that exact command shape has been proven on a test user.
- **Dates must be `YYYY-MM-DD HH:MM:SS`.** The device stores only the date
  (`20261231`). Sending the compact form `20261231` was stored as `20260100`.
- **An end date alone doesn't block anyone.** Blocking needs two settings:
  - The device-wide **Expiration Rule** (System/Attendance/Access settings) set
    to **"Keep user, don't save T&A records"**. Never pick "Delete user": it
    erases the member's face when they expire.
  - Each user's **expiration mode** set to "Expired Date". Its choices are
    None, Expired Date, Entries, and Expired Date and Entries.

  That per-user mode is not in `USERINFO`, and the server can't see or set it
  yet. A user created from the server starts on **None**. These fields were
  accepted with `Return=0` but changed nothing, at creation or on update:
  `Expires=1`, `ValidCount`, `ExpireType`, `ExpiresMode`, `ExpiredType`,
  `ValidType`, `Expire` and `UserExpires`. eSSL's PC SDK sets it with
  `SetUserValidDate(…, iExpires 0–3, …)` over port 4370, not over push. Next
  steps:
  - Ask eSSL for the ADMS/PUSH protocol for firmware `ZAM70-NF24HA-Ver3.3.11`,
    PushVersion `Ver 3.1.0S-20241113`.
  - Fallback: staff set "Expired Date" once on the device at enrollment. With both on, changing `EndDatetime` from the server worked both ways:
  31 Dec 2026 → verified, 20 Oct 2026 → "Fail to verify, invalid user". That
  is the door-control mechanism. It works offline, because the device checks the
  date itself.
- **Biometric data the device sends anyway.** After a remote enroll, the
  device immediately posts the face template **and a JPEG of the face**
  (`TYPE=9	PIN=…	TMP=…	BIOPHOTO=…`) with an empty `table`. Replying to
  `DATA QUERY USERINFO` also sends the user's fingerprint templates as
  `FP PIN=…	TMP=…` lines inside an OPERLOG post. Filtering by table name is
  not enough. The receiver and the relay must drop any line carrying
  `TMP=`/`BIOPHOTO=`/`Content=`/photo fields, by content, before logging or
  forwarding. Neither does that yet.
- The device stays on a remote enroll screen until the person finishes or it
  times out. It only picks up a command at its next poll, so the handshake's
  `Delay` sets how long staff wait after pressing Enroll.

## Historical live eSSL handoff — 2026-10-21

A new session picking this up should read this section, then "Device commands"
above for the exact command strings and the traps.

**Where things were (updated 2026-10-22; deployment status superseded by the 19 Nov audit above)**
- On `dev`: the live `/iclock` receiver (`b19953f`, Phase 1) with the command
  queue (`339dfa6`, Phase 2), `features/smart-access/adms-protocol.ts`, the relay
  worker in `workers/essl-relay/` (`npm run test:essl-relay`), and
  `scripts/device-push-probe.mjs` with its `.aspx` fix (`ed323d5`).
- The relay is **deployed** at `push.myfitdesk.app`, forwarding to dev with the
  bypass secret. It is still a plain pass-through: no biometric filter and no
  front desk yet (P1-c, P1-d).
- A git worktree at `../FitDeskApp-essl` was used for the relay work. Everything
  in it is on `dev`, so it can be removed.
- Migrations: **0121** + AdminMyFitdesk **1034** (Phase 1) and **0123** + **1035**
  (device history) are applied to dev and verified. **0122** (Phase 2) is
  written and tested but **not applied anywhere**. **None of 0121, 0122, 0123
  is on prod** (checked 2026-10-22; prod has 0113 only). Check
  `supabase/migrations` and `supabase/apply` for the next free serial before
  allocating one.
- Nothing has been sent to a production device. See "Phase 1 status" and
  "Phase 2 status" below.

**Test device state at the end of 2026-10-21**
- Serial `NYU7252101091`, IP 192.168.29.83 on the owner's JioFiber Wi-Fi.
- 138 users, 141 fingerprints, **1 face**. That face is user 9001 "Imran",
  valid until 2030-12-31, expiration mode "Expired Date". The other 35 faces
  were wiped by the `PIN=` delete trap.
- Device-wide Expiration Rule = "Keep user, don't save T&A records".
- Cloud Server was pointed at the laptop (192.168.29.53:8082), and that test
  server has been stopped. Point the device at `push.myfitdesk.app` once the
  relay is live, or switch Cloud Server off.
- Test users 9997–9999 were deleted on the device.

**Owner decisions (2026-10-21)**
1. Order of work: attendance → enrollment → door control → opt-in cloud backup.
2. **Device registry.** Only MyFitDesk (platform admin) links a serial to a
   gym/branch. The gym owner and the admin screens show it **read-only**; a
   change means the gym contacts MyFitDesk support.
3. **Enrollment** is driven from Member Details:
   - icon-only buttons (proper Lucide icons, no emoji, no text) for face,
     fingerprint and card;
   - each one enrolls, re-enrolls or deletes;
   - MyFitDesk assigns a readable numeric enrollment ID.
4. **Door control** uses the device's own per-user end date. It works offline.
   It is never driven automatically by the gym's own MyFitDesk billing.
5. **Event-based on our side** ("front desk", below). The device has to poll,
   but routine polls never reach Vercel.
6. **Opt-in cloud backup** of biometric templates (Phase 4) is gated on the gym
   owner's explicit consent in a dialog. This **changes** the original rule:
   - Before: "never store a face or fingerprint".
   - Now: "store templates only as an encrypted backup, only for gyms that
     opted in, used only to restore their own devices". Without opt-in,
     nothing is stored.
7. Profile picture: **taken with the phone or computer camera** (Add member and Edit
   member have Take photo), or, **changed 2026-10-23 by the owner**, the face photo the
   device posts after a face enrollment MyFitDesk asked for. The receiver reads only that
   JPEG (never the template next to it), and only when the member has no picture yet; a
   fingerprint-only enrollment, or a member who already has a picture, changes nothing.
   Optional and automatic: no setting. Built in `extractFacePhotos` (adms-protocol.ts), the
   receiver hook and `saveFacePhoto` (src/app/iclock/[...path]/route.ts). **Not yet seen on a
   real device**: the photo field name is not recorded (the code tries any non-template field
   that decodes to a JPEG), and the relay must forward the empty-table post unfiltered.
8. Card enrollment: later, when a test card is available.

**Still open (ask the owner / eSSL)**
- **Expiration mode for new members** blocks Phase 3. A member created from
  the server starts on "None", so its end date is ignored. Already tried with no
  effect: `Expires`, `ValidCount`, `ExpireType`, `ExpiresMode`, `ExpiredType`,
  `ValidType`, `Expire`, `UserExpires`. ZKTeco's published push documents name
  no such field (searched 2026-10-21; `ValidInfo` is an ID-card field). The
  owner chose two tests for **2026-10-22**:
  1. throwaway users 9990–9997, each sent with one more candidate field, checked
     on the device by the owner;
  2. a USB "User data" export, comparing 9001 (Expired Date) with a "None" user.
  Also ask eSSL support. Fallback: staff set "Expired Date" on the device once,
  at enrollment, and MyFitDesk shows a reminder.
  **Test tool (2026-10-22):** `node scripts/device-expiry-field-test.mjs` is the
  laptop server for test 1. It queues only `INFO`, `DATA QUERY USERINFO` and
  `DATA UPDATE` for PINs 9990–9997 (plus a read-only query of 9001), never a
  delete, refuses to write if any of those PINs already exist, and drops
  biometric lines. Candidates: 9990 control (real Start/End dates only), 9991
  `ExpireMode`, 9992 `UseValidDate`, 9993 `UserValidTime`, 9994 the
  access-controller shape `DATA UPDATE user … StartTime/EndTime`, 9995
  `ExpiryMode`, 9996 `EnableExpire`, 9997 eight names at once. Verified only
  against a simulated device, not the real one. The owner reads each user's mode
  on the device and deletes 9990–9997 there afterwards.
  **Results, 2026-10-22 (real device, all negative):**
  - None of 9990–9993 or 9995–9997 came up as "Expired Date" (9994, the
    access-controller shape, created no user). The device ignored every extra field.
  - A `DATA QUERY USERINFO` reply for 137/140 (Expired Date) carries the same
    fields as for 138/139 (None): only the dates differ (set via the device UI,
    Start and End default to today; "None" stores `0`/`0`). Users sent from the
    server with real dates still showed None, so the dates are not the switch.
    `Grp`, `TZ`, `Pri` and `Verify` are identical for every user.
  - The device's menu is "User Expiration Rule → Expiration Options": 1 None,
    2 Expired Date, 3 Entries, 4 Expired Date and Entries. Setting 138 to Entries
    (5) and 139 to option 4 (7) pushed a `USER` line with **no count and no mode**.
  - With `TransFlag=… EnrollUser ChgUser` in the handshake the device pushes a
    `USER` line whenever a user is saved on it (plus short `OPLOG` entries). No
    mode in any of them.
  - `DATA QUERY tablename=user,fielddesc=*,filter=…` is refused (`Return=-1004`).
  - Date shapes sent at creation (9980 with times, 9981 start = end, 9982 end only):
    stored correctly, mode still None on all three.
  - **USB export (Menu → USB → Download → User data) holds no mode either.** It writes
    `user.dat` (152 fixed 72-byte records: internal id, privilege, password, name,
    card, group, timezone, user ID), `template.fp10`, `biotemplate.dat` and a
    `biophoto` folder. The records for 137/140 (Expired Date) are byte-identical to
    138 (None) in every field, and there are no date fields at all. So the mode and
    the dates are stored elsewhere on the device and are not in this export.
  - So over this push protocol the mode and the entry count are neither readable
    nor settable. Left: the USB "User data" export (may show the stored column),
    eSSL support, the PC SDK over port 4370 (`SetUserValidDate`, needs a program
    inside the gym's network), or the staff-sets-it-once fallback.
  - **PC SDK over port 4370, 2026-10-22: does not connect.** eSSL's own
    "Expiration Rule" tool (`StandaloneSDKDemo.exe`, SDK 6.3.1.37) sets the mode
    with `SetUserValidDate(machine, userId, Expires, ValidCount, Start, End)`,
    `Expires` 0 None / 1 Expired Date / 2 Entries / 3 both (SDK manual §5.2.16).
    But neither that tool nor a read-only `Connect_Net` with SDK 6.3.1.55 (64-bit,
    all DLLs current) could connect: error -2 ("failed to initialize"), with Comm
    Key 0, after a device restart, and with Cloud Server off. The port is open, but
    the device answers a classic TCP `CMD_CONNECT` with command 6001 (`0x1771`),
    not `ACK_OK`, and ignores UDP. This firmware's PC protocol is not the one the
    SDK speaks. Next: ask eSSL support for an SDK supporting
    `ZAM70-NF24HA-Ver3.3.11`, or the push field for the expiration rule.
  - **Owner decision, 2026-10-22: no staff fallback.** Gym staff will not set
    "Expired Date" per member, and eSSL support is not answering. Door control
    must work from MyFitDesk over push alone. Next candidate: point an expired
    member's `TZ` at a no-access time zone (one-time setup per device, done at
    installation), and back to time zone 1 on renewal. Untested. This model shows
    no access time-zone menu (Date Time → Select Time Zone is the clock), so the
    current candidate is `Verify=3` (password only) plus a random `Passwd`:
    `scripts/device-verify-lock-test.mjs` (`--mode lock|unlock`, user 137).
  - **`Verify=3` + random `Passwd` does NOT block (corrected 2026-10-22).** The
    device stored it (`Return=0`, readback `Verify=3`, password set, dates intact),
    but the owner confirmed 137's face still **verified**. An earlier note here
    said it worked: that came from the first lock run, whose dates had been
    corrupted to `20260100` (see "Date trap"); 137 was on "Expired Date", so the
    refusal was the expired date, not the verify mode. Per-user verify mode is
    not enforced on this device.
  - **Retest with well-formed dates (2026-10-22): still None.** New users
    9970 (`Expires=1, ValidCount=0`), 9971 (dates only) and 9972
    (`Expires=3, ValidCount=5`), created by `scripts/device-expiry-retest.mjs`,
    all showed expiration option None. So `Expires` is the SDK's *parameter*
    name, not the device's field name.
  - **The device's real field names, from the SDK binaries (2026-10-22):**
    `zkemkeeper.dll` 6.3.1.55 holds the column header it sends for
    `SetUserValidDate`: `PIN2	valid	VaildCount	StartDatetime	EndDatetime`
    (`VaildCount` misspelled in eSSL's own code), and `zkemsdk.dll` holds the
    new-firmware user table columns:
    `Pin,Name,Password,CardNo,Pri,f,Group,IsGroupTz,verified,valid,ValidCount,StartDatetime,EndDatetime,Timezone1,Timezone2,Timezone3`.
    `StartDatetime`/`EndDatetime` are the same names push `USERINFO` already
    uses, so `valid` (lowercase) is the mode column and the next candidate.
    Not yet tried over push: `valid`, `VaildCount`.
  - **`valid` / `VaildCount` / `Valid` over `DATA UPDATE USERINFO`: also None**
    (9973–9976, 2026-10-22).
  - **eSSL's own push server, read from its code (2026-10-22).** eSSL publishes
    eBioServer New (`etimetracklite.com/downloads/eBioServerNew.zip`, an IIS/.NET
    push server with per-employee "Expiry From/To"). Its `eBioServerLibrary.dll`
    (`DeviceManagement.GetDeviceCommands`) was read as IL without running it:
    - **Add/update user:** `DATA USER PIN=…	Name=…	Pri=…	Verify=…	Card=…	Grp=…	[TZ=0001…	]Passwd=…`
      and, only when an expiry is set, `	Expires=1	StartDatetime=…	EndDatetime=…`.
      The verb is **`DATA USER`**, not the `DATA UPDATE USERINFO` we send. With no
      expiry it uses 2000-01-01 → 2037-12-31 and omits `Expires`.
    - **Block / Unblock user** (`App_Code.dll`, `DeviceCommand_BlockUnBlockUser`):
      `DATA UPDATE USERINFO PIN=…	Name=…	Grp=100` to block, `Grp=1` to unblock.
      It blocks by moving the user to an access group that does not exist (1–99).
    - It also pushes `DATA UPDATE AccGroup`, `AccUnLockComb` and `AccTimeZone`
      (access groups and time zones), so this device class takes them over push.
    Tested 2026-10-22: eBioServer's exact `DATA USER … Expires=1 …` command
    (9977 date-only, 9978 date-time) created both users with `Return=0` and the
    dates stored, but the expiration option still shows **None**. `DATA USER` is
    an alias of `DATA UPDATE USERINFO` on this firmware.
  - **"None" really ignores the dates (proven 2026-10-22, by face).** User 137 was
    switched to None on the device, then given `EndDatetime` 20 Oct (past) over
    push (readback `20261020`): its face still **verified**. So the native expiry
    cannot be used from MyFitDesk on this firmware. Door control uses a block.
  - **eSSL's `Grp=100` block does not work here (2026-10-22).** 137 (on None,
    end date 31 Dec) rewritten with `Grp=100`: `Return=0`, readback `Grp=100`,
    face still **verified**. This attendance-type device (`DeviceType=att`) does
    not enforce access groups; eBioServer's block is meant for access-control
    models.
  - **Where this leaves door control (2026-10-22):** nothing MyFitDesk can send
    over push has blocked a face on this device: not the expiry fields, not
    `DATA USER … Expires=1`, not `Verify=3`, not `Grp=100`. The only refusal ever
    seen is a user whose option is **Expired Date (set on the device)** with a past
    `EndDatetime`; with that option on, moving the end date from MyFitDesk works
    both ways. Untested candidates: the face template's own `Valid` flag
    (eBioServer sends `DATA UPDATE FACE PIN=…	FID=…	Valid=1	…`), which needs the
    member's template, i.e. storing biometric data (an owner and legal decision);
    or an eSSL access-control model that enforces groups.
  - **Step 0 of the Valid test, read only (2026-10-22, `scripts/device-biometric-probe.mjs`,
    user 137):** the device hands templates back over push, and each one carries
    `Valid`. `DATA QUERY BIODATA Type=9	PIN=137` → `BIODATA Pin=137 No=0 Index=0
    Valid=1 Duress=0 Type=9 MajorVer=40 MinorVer=1 Format=0 Tmp=<756 chars>`.
    `DATA QUERY FINGERTMP PIN=137` → `FP PIN=137 FID=0 Size=1304 Valid=1 TMP=<1304
    chars>`. `DATA QUERY USERINFO` returns the USER line plus both. `DATA QUERY
    BIODATA Type=1` and `DATA QUERY FACE` return Return=0 but nothing, so on this
    firmware faces are `BIODATA` and fingerprints are the old `FP`/`FINGERTMP`
    table. The device also sent one other member's BIODATA line unasked. Nothing
    was written, and no template was stored.
  - **What eBioServer itself sends, read from its DLLs (2026-10-22, inspection
    only — `App_Code.dll`/`eBioServerLibrary.dll` under
    `Downloads/eBioServerNew-download/extracted/.../Iclock/bin`, strings + the
    ReflectionOnly `il-dump.ps1`, no code run).** eSSL's own push server has a
    *small, fixed* command vocabulary and **no expiry or per-template disable in
    it at all:**
    - The only user-write command is
      `C:UniqueId:DATA UPDATE USERINFO PIN=<pin>	Name=<name>	Grp=<grp>` —
      **PIN, Name and Grp only.** No `Verify`, no `TZ`, no `StartDatetime`/
      `EndDatetime`, no `Expires`/`ValidCount`/`ValidDate` anywhere in any
      USERINFO command across the whole `bin` (the only `Expires` strings are
      web-login password expiry, unrelated).
    - "Block User"/"UnBlock User" are the UI labels; the block is the known
      `DeviceCommand_BlockUnBlockUser`, i.e. it changes **Grp**. There is **no**
      `DATA UPDATE FINGERTMP … Valid=` or `DATA UPDATE BIODATA … Valid=` command
      — the `BIODATA Pin=`/`FP PIN=` strings are for *parsing uploads*, not
      writing a Valid flag. eBioServer never touches a template's Valid field.
    - Other commands: `ENROLL_FP PIN=`, `ENROLL_BIO	TYPE=9	NO=0	PIN=` (+ `FID`/
      `RETRY`/`OVERWRITE`), `CHECK`, `DATA QUERY ATTLOG`, `CLEAR LOG`,
      `SET OPTION`, `AC_UNLOCK`, `REBOOT`. Commands sit in a `DeviceCommands`
      table and are handed out at `getrequest.aspx`.
    - **Conclusion: eSSL's own software has no push-based way to expire or block a
      member that this device honours.** Its block is Grp (already tested here,
      does not block on this attendance device). It sets no end date remotely, so
      the device-only "Expired Date" option really is the only expiry path, which
      confirms the ruled-out per-member step is not avoidable through eSSL's own
      mechanism. The face-template `Valid=0` idea has **no precedent in eSSL's own
      server** — they never disable a template; they block the user via Grp or
      re-enroll/remove the biometric.
  - **The "Expiration Rule" SDK tool eSSL handed over, read 2026-10-22
    (`Desktop/Expiration Rule/.../Expiration Rule Release`, inspection only).**
    It is the standalone zkemkeeper PC SDK demo (`StandaloneSDKDemo.exe` +
    `Interop.zkemkeeper.dll`, 32-bit SDK DLLs in `32bit/`, SDK 6.3.1.37). Its
    "UserMng → Valid Date" screen is exactly `SetUserValidDate`: `UserID`,
    `Expires` (**0 No limit, 1 Expired Date, 2 Entries, 3 Expired Date And
    Entries**), `StartDate`, `EndDate`, `Count` (0–10000). The IL of
    `SDKHelper.sta_SetUserValidDate` confirms it: it checks the connection, reads
    those fields, formats the dates as `YYYY-M-D 00:00:00`/`23:59:59`, and calls
    the SDK's `SetUserValidDate`. **So this IS the one software call that sets the
    device's "Expired Date" mode AND the end date in one shot, with no per-member
    menu step** — the thing we wanted. Its catch is the transport: the zkemkeeper
    SDK talks the **legacy pull protocol on TCP 4370**, not push.
  - **Why it won't connect, pinned down 2026-10-22.** The demo shows
    `Unable to connect the device, ErrorCode=-2` (and `-307`). It is **not** a
    closed port: `Test-NetConnection 192.168.29.83:4370` → **TcpTestSucceeded=
    True** (ping off; the device web port 80 is closed). 4370 is open but answers
    with the **push protocol** (the earlier raw handshake reply `6001`), so the
    legacy SDK handshake is rejected → -2. This firmware's 4370 is bound to the
    push/ADMS service, not the standalone SDK listener — consistent with turning
    Cloud Server off + comm key 0 + both SDK versions + reboot all having failed.
    **Net: the right software call exists, but this push firmware does not expose
    the legacy SDK it needs.** The narrow question for eSSL: *does ZAM70-NF24HA
    Ver3.3.11 support the standalone/PULL zkemkeeper SDK on 4370 at all, or is 4370
    push-only on this firmware?* If push-only, `SetUserValidDate` can never reach
    it, and door control needs the push "Expired Date" set on the device or
    different hardware.
  - **Push vs SDK field comparison, 2026-10-22 — no new field to try.** The SDK
    and push both write the *same* user record; the only thing that blocks is the
    per-user **expiration mode** (`Expires` 0–3). The dates (`StartDatetime`/
    `EndDatetime`) are shared and push already writes them — but the mode flag is
    simply **not in this firmware's push `USERINFO` command**, and all 11 candidate
    names were already None. The native SDK DLLs (`zkemsdk.dll`, `commpro.dll`,
    etc. in `32bit/`) are **packed — zero readable strings**, so they do not reveal
    the wire field name either. And the device-wide Expiration Rule toggle is
    necessary but **not sufficient** on its own: blocking still needs the per-user
    mode = "Expired Date" (confirmed above), which push cannot set. So no field
    from this SDK folder unlocks a push-only block; the realistic paths are
    unchanged (one-time "Expired Date" per member at enrollment + push the dates;
    or eSSL enabling the legacy SDK on 4370; or access-control hardware).
  - **How `SetUserValidDate` actually works, read 2026-10-22 (IL of
    `SDKHelper.sta_SetUserValidDate` + the interop signature).** The COM contract
    is `SetUserValidDate(int machineNo, string UserID, int Expires, int
    ValidCount, string StartDate, string EndDate) : bool` — plus a
    `SetUserValidDateBatch(int machineNo, string Datas)` that takes a tab-joined
    rows blob. The demo just: checks connect state, reads UserID + the `Expires`
    combo (0–3), formats the dates as `YYYY-M-D 00:00:00` / `… 23:59:59` (defaults
    to today), range-checks Count 0–10000, and calls the one COM method; the real
    protocol work is inside the **packed** `zkemsdk.dll`, which has no readable
    strings, so the wire bytes/table name are not recoverable from these files.
  - **The important consequence: validity is its OWN device operation, not a
    `USERINFO` field.** `SetUserValidDate` is a separate COM call from
    `SSR_SetUserInfo`, and the batch columns are `PIN2	valid	VaildCount
    	StartDatetime	EndDatetime` (ZKTeco's own misspelling "Vaild"). **That
    explains every past failure cleanly:** we sent the mode as a field *inside*
    `DATA UPDATE USERINFO`, but the device never stores the mode there — it lives
    in a separate validity record. So the untried push shape is a *separate*
    command/table, not another USERINFO field. Candidate to ask eSSL for (or try):
    the ADMS/push equivalent of `SetUserValidDate` — e.g. a `DATA UPDATE` to a
    user-validity table carrying `PIN/valid/VaildCount/StartDatetime/EndDatetime`,
    distinct from `USERINFO`. The exact table name is the one thing still missing,
    and it is the precise, narrow question for eSSL now.
  - **Table and column found in the SDK binaries, 2026-10-22 (strings on the
    native DLLs in `32bit/` — they are plain PE, not packed; the earlier
    `strings -e a` run failing to 0 lines was a flag quirk, not encryption).**
    `zkemsdk.dll` carries the device's own **`user` table schema** verbatim:
    `Pin,Name,Password,CardNo,Pri,f,Group,IsGroupTz,verified,valid,ValidCount,
    StartDatetime,EndDatetime,Timezone1,Timezone2,Timezone3`. So the expiry mode is
    the **`valid`** column (+ `ValidCount`) of the **`user`** table — NOT a separate
    table after all; it sits in the same record as `StartDatetime`/`EndDatetime`.
    The template table is `Pin,Valid,Duress,Type,MajorVer,MinorVer,Format,No,Index,
    Tmp`. Three protocols write the `user` table: the **standalone SDK**
    (`zkemsdk.dll`, `Z_SetUserInfo`/`SetUserValidDate`, binary on 4370 — this
    firmware answers push on 4370, so unavailable), the **PullSDK** for access
    panels (`commpro.dll`/`plcommpro.dll`, `CMD_SET_DATA tablename=user`, binary —
    a different device family), and **push/ADMS** (`DATA UPDATE USERINFO`, text —
    what MyFitDesk uses).
  - **Why this is the floor, not a new lever.** Push `USERINFO` is a *reduced*
    projection of the `user` table: it renames and drops columns (`Password→Passwd`,
    `CardNo→Card`, `Group→Grp`, `Timezone1→TZ`) and **omits `valid`/`ValidCount`
    entirely**; and the raw-table route (`DATA QUERY tablename=user,fielddesc=*`) is
    refused `-1004`. `valid`/`Valid`/`ValidCount`/`VaildCount` were all already None
    as `USERINFO` fields. So the `valid` column is real and named, but on this push
    firmware it is simply not writable: USERINFO doesn't carry it, and raw `user`
    access is blocked. There is no hidden push table name that unlocks it — the SDK
    writes `user` over a binary 4370 protocol this firmware doesn't serve. The only
    push combination not yet tried is `valid=1` + correct-format dates **while the
    device-wide Expiration Rule toggle is ON** (prior `valid` tests may have had the
    global toggle off); worth one check, but low odds given USERINFO's field set.
  - **That last check was run 2026-10-22 and FAILED — push cannot set the mode,
    confirmed.** With the device-wide Expiration Rule toggle ON, user 137 was sent
    `DATA UPDATE USERINFO PIN=137 … StartDatetime=2026-01-01 00:00:00 EndDatetime=
    2026-10-21 00:00:00 valid=1 ValidCount=0` (correct date format, a *past* end
    date). `Return=0`, the dates applied (readback showed `StartDatetime 20260101
    EndDatetime 20261021`), but **137's on-device expiration setting still read
    "None"** — so the `valid`/`ValidCount` fields were ignored exactly like every
    other candidate. This is the end of the push road for the expiry mode: the
    `valid` column is confirmed real (in the SDK's `user` schema) but confirmed
    unreachable through this firmware's push `USERINFO`. **Door control over push
    alone is not possible on this device.** The only working levers remain: (1) set
    "Expired Date" once per member on the device at enrollment, then MyFitDesk
    pushes the dates (proven both ways); (2) eSSL enabling the legacy SDK on 4370;
    (3) access-control hardware. 137 was left with a past end date on mode None (so
    it still verifies); restore its dates with
    `device-expiry-retest.mjs --start 2026-10-22 --end 2026-12-31 --write 137:`.
  - **A separate `DATA UPDATE <table>` expiry command is also rejected — tested on
    the device 2026-10-23, `Return=-1004`.** A search-engine AI (Gemini) suggested
    a second push command to a `user_ext` sub-table (`ExpiredTime`,
    `UserExpiryType=1`). Those names appear in NO eSSL binary (fabricated), but the
    push firmware could in principle accept names the SDK doesn't, so it was tested
    on the real device (`device-userext-expiry-test.mjs`): throwaway users 9960/9961
    created fine via `USERINFO` (Return=0), then **both** `DATA UPDATE user_ext Pin=…
    ExpiredTime=… UserExpiryType=1` **and** `DATA UPDATE user Pin=… valid=1 ValidCount=0
    StartDatetime=… EndDatetime=…` came back **`Return=-1004`** (unknown table/command),
    and both users stayed mode "None". So the device's push parser accepts only its
    fixed command set — `USERINFO`, `FINGERTMP`/`BIODATA`, `INFO`, `CHECK`, `CLEAR
    LOG`, `SET OPTION`, `AC_UNLOCK`, `REBOOT`, `DATA QUERY ATTLOG` — and neither the
    real `user` table nor any invented sub-table is reachable over push. **This is
    the device's own final word: the expiry mode cannot be set over push on this
    firmware.** (The AI's other idea, delete the biometric on expiry and re-enroll on
    renewal, would work mechanically but requires MyFitDesk to STORE members' face/
    fingerprint templates — a DPDP/privacy decision against the standing "don't store
    biometrics" rule — and the hard-delete automation is safety-sensitive to build.)
    Device test users to delete on the device menu: see the register under "Test
    users on the device" below. Older list, superseded: 9960, 9961, 9970–9978, 9980,
    9990–9997.
  - **Legacy SDK connection retried cleanly 2026-10-23 and still fails — the SDK
    route is closed for good on this firmware.** The owner ran `StandaloneSDKDemo.exe`
    (SDK 6.3.1.37) with the correct device IP `192.168.29.83`, port `4370`, CommKey
    `0` (the device's own PC Connection menu showed port 4370 / CommKey 000000, a
    match). First attempt with the laptop IP by mistake → `-307`; with the device IP
    → `-2`. Then the key experiment: on the device, **Cloud Server Setting →
    Server Address changed from `192.168.29.53` to `0.0.0.0`** (push disabled) and the
    **device rebooted** — the one sequence never cleanly done before — and the SDK
    **still returned `-2`**. So port 4370 is a push/ADMS-only listener on this
    firmware even with no cloud server configured; the standalone zkemkeeper SDK is
    not served at all. `SetUserValidDate` can never reach this device. (Restore the
    device afterward: Cloud Server Setting → Server Address back to `192.168.29.53`,
    Port `8082`, reboot.) **This closes the last avenue. Every route to set the
    per-user expiry mode remotely — push fields, push tables, eBioServer, the PC
    SDK — is now exhausted and negative.** Remaining real options unchanged: one-time
    "Expired Date" per member on the device at enrollment + MyFitDesk pushes dates;
    delete-and-re-enroll (needs biometric storage); or access-control hardware.
  - **Date trap, found 2026-10-22:** the device *reports* `StartDatetime` /
    `EndDatetime` as `YYYYMMDD` but misreads that shape when it is sent back:
    writing `20261022` stored `20260100`, which expired user 137 and spoiled the
    first Verify test (the face failed, but the dates alone explain it). Always
    write `YYYY-MM-DD HH:MM:SS`. `device-expiry-live-test.mjs` rewrote 138/139 the
    old way, so their dates are probably wrong too. The app itself is not affected
    today: 0122/0126 create users with `StartDatetime=0`/`EndDatetime=0`. Any
    future block/unblock write that copies a user's fields back must convert them.
- **`Valid` / `Valid_Info` retest, 2026-10-24 (`scripts/device-expiry-retest.mjs --create`).**
  Users were created over push with the exact add-user command plus one extra field and
  dates in `YYYY-MM-DD HH:MM:SS`. Every write returned `Return=0` and the readback kept
  only `StartDatetime`/`EndDatetime`:
  - 9980 `Valid=1,ValidCount=0` (2026-10-24 → 2026-12-31): option **None**.
  - 9981 `Valid=1,ValidCount=0` (same dates): option **None**.
  - 9982 `Valid_Info=2026102420261231` (start and end joined as `yyyyMMddyyyyMMdd`): sent,
    `Return=0`; the owner has not yet reported its option on the device (expected None).
  The PINs 9980–9982 had been used by the earlier date-shape test above and were free again
  (the script aborts if a PIN still exists). From here on, test PINs are never reused.
- **`ValidInfo` / `Valid_Info` / `ExpiredTime` as USERINFO fields, 2026-10-24: all sent
  with `Return=0`, none echoed back.** 9983 (`ValidInfo=2026091320261026`), 9984
  (`ExpiredTime=2026-12-31 23:59:59`) and 9985 (`ExpiredTime=2026-10-24`). The owner
  reported that 9985 showed **None**, and that switching it to "Expired Date" on the
  device then showed the dates MyFitDesk had pushed. That is the already-known behaviour
  (one-time "Expired Date" on the device, dates pushed by MyFitDesk), not evidence that
  `ExpiredTime` did anything: the dates shown are the standard `StartDatetime` /
  `EndDatetime` (2026-10-24 → 2026-12-31), which the device stores whatever the mode.
  Results for 9982–9984 not yet reported.
- **Device-wide `SET OPTIONS UserTimeType=1`, 2026-10-24 (`scripts/device-set-option-test.mjs`).**
  The command came from a search-engine AI answer (not from any eSSL/ZKTeco document, so the
  key name is unverified). Sent exactly as `SET OPTIONS UserTimeType=1` (plural). The device
  answered **`Return=0`**, unlike every unknown `DATA UPDATE <table>` (`-1004`), so the verb is
  accepted; whether it stored or ignored the key is not known, and user 139 read back
  unchanged. This is a device-wide setting, not per user; it may now be stored on the device.
  The two alternates from the same answer, `IsExpiredTimeFun=1` and `ValidateTime=1`, are not
  yet sent. Option on the device (139's expiration, or the device-wide Expiration Rule menu) not
  yet reported.
- **Push mode, reported by the owner 2026-10-24: the device is set to "T&A Push" and its menu
  can switch between T&A Push and AC Push.** Every test above ran in T&A Push, the attendance
  dialect, which is why the expiry, group and access fields were ignored. AC Push is the
  access-control dialect, so it is the first thing worth trying for door control. Not yet
  tried. Before switching: take a USB user export (Menu → USB → Download → User data) as a
  backup, because whether a mode switch keeps or clears users and templates is unknown; point
  the device at the laptop listener, not the production relay, so only the handshake and
  commands are observed; and expect the handshake (`DeviceType`, push version) and the command
  set to differ.
- **AC Push mode observed on the real device, 2026-10-24 (this device really does switch).**
  How it was found: after the owner switched to AC Push, the device stopped reaching a plain-HTTP
  listener. A `pktmon` capture (`scripts/capture-device-traffic.ps1`) showed it connecting to
  port 8082 and sending a **517-byte first packet**, and the listener replying with 47 bytes
  (Node's "400 Bad Request") and closing. That is a **TLS ClientHello**: `scripts/device-push-probe.mjs`
  was given `--tls-cert/--tls-key`, and with a throwaway self-signed certificate the device
  completed the handshake, so **it does not verify the server certificate**.
  - **Transport:** HTTPS, even to a bare `IP:8082` with Domain Name off. The ClientHello offers
    TLS 1.0–1.3, ALPN `http/1.1`, no SNI. T&A mode used plain HTTP (see "HTTPS and domain names").
  - **Handshake:** `GET /iclock/cdata.aspx?SN=…&options=all&pushver=3.1.2&DeviceType=acc`, user
    agent `iClock Proxy/1.09`, then a new **`POST /iclock/registry.aspx`** (`Content-Type:
    application/push`, ~1.7 KB, comma-separated `Key=Value`), repeated every ~15 s while the
    handshake reply carries `Delay=10`. Neither `registry.aspx` nor `DeviceType=acc` is handled by
    the current receiver or relay.
  - **What the registry says about the hardware** (same firmware `ZAM70-NF24HA-Ver3.3.11`, push
    version `Ver 3.1.0S-20241113`): `LockCount=1`, `ReaderCount=2`, `AuxInCount=1`,
    `RelayStateFunOn=1`, `MachineTZFunOn=1` (time zones), `DisableUserFunOn=0`,
    `StopAllVerify=0`, `AutoClearDay=0`, `FirstDelayDay=0`, `DelayDay=0`, `FaceFunOn=1`,
    `FingerFunOn=1`, `BioPhotoFun=1`, `MultiBioDataSupport`, `AccSupportFunList=…`,
    `~MaxUserCount=30`. So in this mode the device reports a door relay and access features that
    T&A mode never mentioned. Not yet known: the AC command grammar, whether existing users and
    templates survived the switch, and whether the expiry fields are accepted.
  - **Why the production relay showed a red server icon:** the device was set to
    `push.myfitdesk.app` with Domain Name on (plain HTTP port 80 in T&A). The relay answers plain
    HTTP fine (`200` to a test handshake), so the likely cause is that AC mode uses HTTPS and/or the
    new `registry.aspx` flow. Not tested against the relay.
  - **Consequence for the code:** the T&A work stays as is. An AC dialect needs a TLS-capable
    endpoint and a `registry.aspx` handler, and its own command builders (see the dialect split).
- **AC Push: the user command works and dates are stored, 2026-10-24 (`scripts/device-ac-explore.mjs`,
  HTTPS listener with a throwaway certificate; allowlist: reads, plus writes only for test PINs 99xx).**
  - **Session flow the device wanted:** `POST /iclock/registry` answered `RegistryCode=…`, then
    `GET /iclock/push` answered with a session options block, then it polls `GET /iclock/getrequest`
    (a plain `?SN=` poll) and uploads `rtstate` / `rtlog` (door sensor, relay and event rows, e.g.
    `event=206`, `eventaddr=1`) on its own. Query answers do **not** come through `cdata`: they
    arrive on `POST /iclock/querydata?type=tabledata&cmdid=…&tablename=…&count=…`, and the
    `Return` code of a `DATA QUERY` is the row count.
  - **Reads that were `-1004` in T&A mode now work:** `DATA QUERY tablename=user,fielddesc=*,filter=…`
    and `tablename=userauthorize` both returned `Return=0`.
  - **The AC `user` table was empty (`count=0`, `filter=*`) after the mode switch.** User 139 and the
    rest are not in it. Whether they are gone or held separately for T&A mode is unknown; the owner
    took a USB backup before switching.
  - **Created test user 9988**, exactly: `DATA UPDATE user CardNo=⇥Pin=9988⇥Password=⇥Group=0⇥StartTime=20261024⇥EndTime=20261231⇥Name=MFD R9988⇥Privilege=0`
    (⇥ = tab). `Return=0`, and a query back returned one row:
    `uid=1 cardno= pin=9988 password= group=0 starttime=20261024 endtime=20261231 name=… privilege=0 disable=0 verify=0`.
    So the AC user table has real **`starttime` / `endtime` (`YYYYMMDD`)** and a **`disable`** flag that
    the T&A `USERINFO` command never exposed. Dates are stored as sent, in the `YYYYMMDD` shape.
  - **First face attempt on 9988, owner on the device: face enrolled on the device itself, then
    verify failed with "invalid time period".** Cause found the same evening: the user had **no
    `userauthorize` row** (the table had 0 rows). `DATA UPDATE userauthorize Pin=9988⇥AuthorizeTimezoneId=1⇥AuthorizeDoorId=1`
    returned `Return=0` and a query back returned one row. (`tablename=timezone` is not readable:
    `Return=-11`.) Separately, 9988 read **`disable=1`** after the enrollment and failed verify
    although nothing of ours set it (it was `0` at creation); it was reset with `…⇥Disable=0` on
    the full user row and reads `disable=0`. Cause of the flip unknown.
  - **Second face attempt, after the authorization row and `disable=0`: "Error, failed to verify".**
    The device's own door log (`rtlog`, uploaded when our listener is up) shows the face **is matched
    to the right user** (`pin=9988`, `verifytype=15`, `eventaddr=1`) and the refusal code changed from
    **`event=23`** (the "invalid time period" attempts, 21:51) to **`event=48`** (21:54 onward). The
    meaning of 48 is not known; the registry's `EventTypes` bitmap was not decoded. Table reads
    tried while looking for what is still missing: `timezone` → `-11` (any filter), `AccTimeZone` /
    `AccGroup` / `AccUnLockComb` / `doorparams` → `-629` (no such table), `holiday` and `extuser` →
    `0` rows. `userauthorize Pin=9988` → 1 row (its fields were not captured).
  - **Device menus seen in AC mode (owner photos, 2026-10-24):** Access Control → Access Control
    Options, **Time Rule Settings** (where time zone 1 lives; contents not yet seen), Holidays,
    Combined Verification, Duress Options. Security Settings → **Standalone Communication: on**
    (SSH on, User ID Masking on); it is unknown whether it was on in T&A mode, so the earlier SDK
    `-2` results are not yet explained by it. Date Time → NTP off, UTC+5:30, 24-hour, `YYYY-MM-DD`.
    Access Logs Settings → Expiration Rule on, option "Keep user, don't…", Authentication Timeout 3 s,
    Recognition Interval 1 s.
  - **Experiment: 9988 reset to `starttime=0`, `endtime=0` (no date limit)**, authorization and
    `disable=0` kept, to see whether the dates cause the `event=48` refusal. Result of the face
    attempt: still "failed to verify", `event=48` again (22:17) with `starttime=0 endtime=0`, so
    **the dates are not the cause**. Also noticed: after the `userauthorize` write, a query of that
    table answers `Return=1` and sends **no rows at all** (before the write it answered `Return=0`
    with `count=0`), so whether the authorization really stored is unclear, although the refusal
    code did change from 23 to 48 at that moment.
  - **Breakthrough comparison, 2026-10-24 22:27: a user created on the device's own menu verifies; ours did not.**
    The owner tried to enrol the same face on a new user 9989 and the device refused "duplicated face"
    (so it recognises the face as 9988), then enrolled a **fingerprint** on 9989 and it **verified**
    (`rtlog event=3, verifytype=1`). The device stored 9989 as
    `uid=2 cardno= pin=9989 password= group=1 starttime=0 endtime=0 name= privilege=0 disable=0 verify=0`,
    while our 9988 had **`group=0`**. Group 0 is the likely reason for `event=48` on the face: the
    group is what ties a user to the door rules. `userauthorize` held two rows afterwards
    (`Return=2`; row data is never uploaded for that table, `Return` is the row count), so our write
    did store. 9988 was then rewritten with **`Group=1`** (everything else as before, dates 0/0);
    face attempt: pending.
  - **PROVEN 2026-10-24 22:30–22:35: in AC Push mode the device enforces `endtime` at the door, and
    MyFitDesk can set it over push.** With 9988 on `group=1`, a face verified (`event=3`); after
    `DATA UPDATE user … Group=1⇥StartTime=20261001⇥EndTime=20261023 …` (yesterday) the same face was
    **refused** (`rtlog event=29`, `verifytype=15`); after `EndTime=20261231` the row was restored
    (access back: **confirmed by the owner**, the face verified again). No on-device "Expired Date" option, no SDK, no manual step.
  - **Refusal codes observed in `rtlog` (what each cost us to find out):** `3` = verified (face or
    finger); `23` = no `userauthorize` row for the user (screen: "invalid time period, failed to
    verify"); `48` = user in `group=0`; `29` = past `endtime` (expired). The registry's own
    `EventTypes` bitmap was not needed. The three things a MyFitDesk-created user needs, in order:
    **`group=1`**, a **`userauthorize` row** (`AuthorizeTimezoneId=1⇥AuthorizeDoorId=1`), and **`disable=0`**.
  - **`disable=1` does NOT block, 2026-10-24 23:54.** 9988 was rewritten with `Disable=1` (everything
    else valid: `group=1`, dates 20261001 → 20261231). A readback confirmed `disable=1` stuck, and the
    face still verified (`event=3`, six times). So on this firmware the `disable` flag is not a block.
    (Earlier the device itself had flipped 9988 to `disable=1` while it failed verify; that was a
    coincidence, the refusal then was `group=0`.) Ways to block a MyFitDesk user that are proven:
    **`endtime` in the past** (`event=29`). `group=0` also refused (`event=48`), but that was never
    tested in isolation from the missing-authorization history, so prefer the end date. Restored to
    `disable=0` afterwards.
  - **AC enrolment from MyFitDesk, first attempt (9990, 2026-10-25 00:00).** 9990 was created with
    `DATA UPDATE user` (`group=1`, dates 0/0) and `userauthorize` (`uid=3`, authorization rows now 3).
    `ENROLL_FP PIN=9990⇥FID=0⇥RETRY=3⇥OVERWRITE=1` (the T&A shape) was accepted into the queue and the
    device answered `Return=-725` after about **66 s**, which is roughly three retry windows, so it
    behaved like a timed-out enrolment rather than an unknown command (an unknown command answers at once,
    `-1004`/`-629`). `templatev10` then had **0 rows** for 9990, i.e. no finger enrolled. Whether the
    device screen switched to a finger prompt, and whether the owner placed a finger, was not reported
    yet. Meaning of `-725` is not known.
  - **AC enrol and delete, 2026-10-25 00:05–00:06 (users 9988/9989/9990).**
    - `ENROLL_FP PIN=9990⇥FID=0⇥RETRY=3⇥OVERWRITE=1`: answered `Return=-725`, **the screen did not change**,
      no template stored. The T&A fingerprint shape does not start an enrolment in AC mode.
    - `ENROLL_BIO TYPE=9⇥NO=0⇥PIN=9990⇥RETRY=3⇥OVERWRITE=1` (the T&A face shape): **the device screen
      switched to face enrol**. First try answered `Return=5` after ~9 s (the face was already enrolled
      on 9988: "duplicated face"). After deleting 9988 it was sent again and answered `Return=6` after
      ~34 s. Meaning of 5 and 6 unknown; the owner has not yet confirmed the enrol finished or that the
      face then verifies as 9990.
    - **Delete works:** `DATA DELETE user Pin=9988` → `Return=0` and the `user` table then listed only
      9989 and 9990; `DATA DELETE userauthorize Pin=9988` → `Return=0`.
    - `DATA QUERY tablename=biodata,…,filter=Pin=…` returned `count=0` both for 9988 (after delete) and for 9990
      (after the enrol), so `biodata` is probably **not** the table AC mode keeps faces in; do not use it
      as proof of presence or absence.
    - The device only polls for work every few seconds, and after a fresh listener start it can take ~15 s
      to reconnect (registry cycle), which is the "late response" the owner saw. A permanent endpoint
      does not have that start-up gap.
  - **Not yet proven:** that the device *enforces* them at the door (needs a face or card enrolled for a
    test PIN and a real attempt after the end date), that `disable=1` blocks, what `userauthorize`
    needs for the door relay to open, and the AC commands for enroll and delete.
- **AC Push transport measured, 2026-10-25 (`push.myfitdesk.app` can serve it).** A passive listener on
  ports 443/8082/8443/… logged the device's TLS hello. With **Domain Name off** and the server set to an
  IP (`192.168.1.8`) it dials the configured port (8082) with **no SNI**. With **Domain Name on** and the
  server `192.168.1.8.nip.io` it dials **port 443 and sends SNI** (`192.168.1.8.nip.io`), ALPN `http/1.1`,
  TLS 1.0 to 1.3 offered; the first three connections after the switch still had no SNI, then it was
  stable. Cloudflare closes a no-SNI handshake (0 bytes) but accepts TLS 1.0 with SNI, and its Worker
  domain answers HTTPS on 443, so **point the device at `push.myfitdesk.app` with Domain Name on**; never
  at an IP. No separate TLS front end is needed. (Earlier worry, now settled.)
- **AC Push dialect handlers, built 2026-10-25** (`adms-protocol.ts`, `adms-receiver.ts`, relay):
  - `POST /iclock/registry` is answered `RegistryCode=<16 hex>` and `GET /iclock/push` with the session
    options block (`RequestDelay`, `TransTables=Transaction`, `Realtime=1`, `SessionID`). Both depend on
    the serial alone (`registryCodeFor` is derived, not stored), so **the relay's front desk answers them
    itself** (no app invocation) and only forwards them when the desk is off. The options ask for door
    transactions only: **not the user table**, so no card numbers or passwords are pushed (the 2026-10-24
    exploration script asked for `User Transaction`; whether the device is happy with `Transaction` alone
    is checked in the live test below).
  - `POST /iclock/querydata?…&tablename=…` is a query answer. `tablename` is now read like `table`
    (`admsTable`). `templatev10` joins the biometric tables (dropped at the relay and the receiver). For
    `tablename=user` only the `pin=` of each row is read (password and name are never touched) and handed
    to the ID ledger as `synced`, the same as the T&A user-list reply.
  - `rtlog` / `rtstate`, whether the device posts them to their own endpoint or as `cdata?table=rtlog`:
    parsed into `{time, pin, event, door, verifyType}` (card number discarded). Event codes on this
    firmware: `3` verified, `23` no `userauthorize` row, `29` past `endtime`, `48` group 0; anything else
    (`206` etc.) is a door sensor row. **Verified events that name a person are ingested as attendance**
    (state 255, so "unknown" in/out); the rest are only counted. The log line carries a histogram of
    event codes (`byEvent`) and never an enrollment ID. Door events from an unlinked or inactive device
    are acknowledged and dropped (they are not buffered by the device anyway); a database failure while
    storing a verified event answers 503 so the device can resend.
  - The handshake log line now records `DeviceType` (`acc` / `att`).
  - **Not built (next):** the receiver still hands an AC device the T&A command templates from
    `claim_next_biometric_command`. `ENROLL_BIO` and `DATA DELETE user` work on AC; `DATA UPDATE USERINFO`
    does not. The AC command builders (`DATA UPDATE user … Group=1 … EndTime`, the `userauthorize` row,
    delete, the expiry end date) need a new migration plus a stored per-device dialect; until they exist,
    do not queue user-upsert commands for an AC device. The rtlog line format is inferred from the field
    names seen on 2026-10-24 and the Zkteco push convention; the live check below confirms it.
- **Remote face enrolment in AC mode needs the server to hand the face back (found and fixed 2026-10-25).**
  Symptom: `ENROLL_BIO TYPE=9 … PIN=…` switched the screen, the person finished, the command answered
  `Return=0`, and yet the user had no face, nothing verified, and enrolling the same face on a second and
  a third user raised no "duplicated face". Cause: in AC Push mode the device does not keep a remotely
  captured face. It POSTs it to `/iclock/cdata.aspx?type=BioData` (`type=9, pin, no=0, major_ver, minor_ver,
  tmp=<756 base64 chars>, biophoto=<JPEG>`) and expects the server to give the template back with
  `DATA UPDATE biodata Pin=…⇥No=0⇥Index=0⇥Valid=1⇥Duress=0⇥Type=9⇥MajorVer=…⇥MinorVer=…⇥Format=0⇥Tmp=…`
  (answered `Return=0`). **Proven on the real device**: after that command the face verified twice
  (`event=3`, `verifytype=15`, `pin=9993`). Acknowledging the upload with `OK` or `OK: 1` made no difference.
  - **Return codes seen for ENROLL_BIO:** `0` captured (and uploaded), `5` the face is already on the device
    ("duplicated face"), `6` nobody presented a face within about 25 to 34 s, `-12` refused at once because
    the device had only just (re)registered: ask again a few seconds later (the retry must be built into the
    app's queue). `DATA UPDATE user` / `userauthorize` answer `0`.
  - **Where it lives:** `adms-protocol.ts` (`isBioDataUpload`, `parseBioDataUpload`, `withoutTemplate`,
    `bioHandbackCommand`, relay command ids from 2 000 000 000 up), `workers/essl-relay/src/index.ts`
    (`bioDataUpload`) and `desk.ts` (`putHandback`; the hand-back comes out in the next poll decision).
    On a BioData upload the relay answers `OK`, keeps the command, and gives it to the device's next
    check-in (a held check-in is released at once); the device's report of it (an id in the relay's range)
    is answered by the relay and never reaches the app, which has no such command.
  - **Biometric data rule, and the one deliberate exception:** the template is held in the desk's memory
    ONLY: a private field, never written to Durable Object storage, never forwarded to the app (the upload
    goes upstream with the `tmp=` cell cut out; the photo stays in it for the member's profile picture),
    deleted when handed over or after 2 minutes, and replaced by a newer capture. It is never logged. This
    is the first time a template is held anywhere in the system, even briefly; **the owner should confirm
    this is acceptable** (the alternative is no remote enrolment in AC mode). Only face (type 9) is handled.
    Fingerprint remote enrolment (`ENROLL_FP` answered `-725` in AC mode) is a separate, unsolved problem.
  - **Verified:** `npm run test:adms` (72) and `npm run test:essl-relay` (39) pass, plus `tsc` and `eslint`.
    **Proven live, end to end, 2026-10-25 12:58 to 12:59 (real device, the real relay and receiver code, a
    fake database):** test user 9993 (which held the face) deleted; user 9994 created and authorized;
    `ENROLL_BIO` sent; the owner presented a face; the device uploaded it (51 KB); the relay answered `OK`,
    forwarded the upload to the app **without the template** (the app saw the 38 KB photo for the profile
    picture); the app received `Return=0` for the enrol; the relay handed the template back as
    `C:2092913319:DATA UPDATE biodata Pin=9994 …`; the device answered `Return=0` (answered by the relay,
    not forwarded); and the owner's next two scans verified as 9994 (`event=3`, `verifytype=15`).
    The harness is `relay-live.mjs` in the session scratchpad, not in the repo.
  - **The app's queue now speaks this mode: migration `0131` (written and tested 2026-10-25, not yet applied
    anywhere).** Requires 0122, 0126, 0127 and 0130.
    - Each device has `push_dialect` (`tna` default | `acc`). The receiver records it from the handshake
      (`DeviceType=acc` or `att`) through `biometric_device_note_dialect` (service role only), so nothing is
      configured by hand. A failure there is only noted in the log.
    - `app.biometric_command_text_for(dialect, kind, id, name, finger)` is the one place a command is written
      for either mode. The attendance-mode text still comes from the old function, unchanged. Door-control
      texts are the ones the real device accepted: person `DATA UPDATE user CardNo=⇥Pin=…⇥Password=⇥Group=1⇥StartTime=0⇥EndTime=0⇥Name=…⇥Privilege=0`,
      permission `DATA UPDATE userauthorize Pin=…⇥AuthorizeTimezoneId=1⇥AuthorizeDoorId=1`, face
      `ENROLL_BIO TYPE=9⇥NO=0⇥PIN=…⇥RETRY=3⇥OVERWRITE=1`, read `DATA QUERY tablename=user,fielddesc=*,filter=*`,
      remove `DATA DELETE user Pin=…` and `DATA DELETE userauthorize Pin=…`.
    - Two new kinds only the queue writes: `authorize_user` and `delete_authorization` (clients still cannot
      queue them, or a delete). Enrolling a new person queues, in order: person, door permission, face. Creating
      a person on its own also queues the permission. Archiving removes the person and the permission; a restore
      before pickup cancels both.
    - `complete_biometric_command`: a face enrolment answered `-12` (device only just reconnected) goes back in
      the queue and shows no failure, up to 4 tries; `5` and `6` fail it with a sentence ("already on the device
      under another ID", "nobody presented a face in time"); a read counts as done when it answers with a row
      count of 0 or more (the AC `Return` is the number of rows).
    - Fingerprint enrolment is refused on a door-control device with a clear message (the working command is not
      known; `ENROLL_FP` answers `-725`).
    - **Tests:** `node scripts/test-biometric-enrollment-db.mjs` (83) runs the real migrations on Postgres (PGlite)
      and covers the order, the retry, the words, archive, the closed functions and the paste-ready scripts;
      `npm run test:adms` (74) covers the receiver recording the dialect. `npm run test:smart-access` passes.
    - **Apply:** paste `supabase/apply/0131_combined.sql` in the SQL Editor of dev (then prod when 0121-0130 are
      there), then `supabase/apply/0131_verify.sql` (one PASS/FAIL table). Deploy the app and the relay too.
    - **Not covered here:** a failed hand-back after a successful capture (the relay answers the device itself,
      so the app still shows the face as enrolled). (`0131` has since been applied to dev and verified 12/12;
      the membership dates are now sent, see 0132 below.)
  - **Date tests on the real device, 2026-10-25 (fingerprints, as the owner chose).** User `ZZ84748A` (and
    `9989`, which holds the same finger) in door-control mode, `DATA UPDATE user … StartTime=⇥EndTime=…` with
    dates as `YYYYMMDD`, `0` = no limit. Today was 2026-10-25; the device clock was right.
    | Set | Scan | Result |
    |---|---|---|
    | `EndTime=20261025` (today) | 14:58:46, `ZZ84748A` | **`event=3` verified: the last day itself still opens the door** |
    | `StartTime=20261026` (tomorrow), `EndTime=20261231`, on both users | 14:59:27, 14:59:31, 14:59:38, 14:59:40, 15:00:06, 15:00:29 | **every one `event=29` (refused)**; a face scan of the real member `145` in the same minutes still opened the door |
    | back to `0 / 0` | read back from the device | both users `starttime=0 endtime=0` |
    So both rules the app needs are proven: the end day is inclusive, and a future start date blocks, with the
    same refusal code (29) as a past end date. Not tested: the exact midnight rollover. Side effects: the
    two test users' names were rewritten to `FingerTest` / `FingerTest2`. Remote capture of a fingerprint
    (`ENROLL_BIO TYPE=1`, 1208-char template) handed back as `DATA UPDATE templatev10 … Template=` also works
    on a letter ID (`ZZ84748A`), but the relay's hand-back and the queue still only do faces.
  - **Membership dates on the door: migration `0132` (written and tested 2026-10-25; the owner pasted the verify
    result, 13/13 PASS, after applying it. The project was not stated, so it is presumably dev: confirm, and
    prod is pending).**
    Requires 0131. Strict: start and end enforced by the device itself, no grace days, even with the network
    down.
    - `app.member_door_window(member)` is the one place that turns terms into the device's window. Terms that are
      `active`, not deleted and not over (end date today or later; live or booked) give **earliest start .. latest
      end**, so a renewal paid in advance extends the end with no gap at the door. No such term (never had one,
      cancelled, frozen, lapsed) gives an end date of **yesterday**, which the door refuses (start left as 0).
      "Today" is the member's branch's own calendar day. A frozen term does not open the door; unfreezing
      (which moves the end date by the paused days) opens it again.
    - New command kind `set_validity` (only the queue writes it; clients cannot queue it): rewrites the person's
      row with the dates. A trigger on `member_subscriptions` (insert, delete, and update of status, dates,
      deleted_at, member) queues it on every door-control device that holds the person, so every path (web,
      Android, admin, SQL) is covered; the trigger only warns on a fault and can never stop a sale.
    - Waiting updates are **merged**: while one is queued, the next change rewrites it. One the device is
      already answering does not block the next (the one-outstanding index excludes this kind), so the final
      state always follows. A person still waiting to be created has the newest window written into the creating
      row instead. A new person is always created with their window in the row, so there is no moment when they
      can open the door unrestricted.
    - A `set_validity` the device took but never answered is asked again (up to 5 tries, like a delete); an old
      one is dropped if a newer is queued; it waits 30 days, not 24 hours. A refusal by the device (non-zero
      return) is recorded as failed; a later change queues the correct window again.
    - Only IDs MyFitDesk **allocated** are rewritten (the row blanks card and password), only on door-control
      devices that hold the person (or are about to). Attendance-mode devices cannot enforce dates and get
      nothing. `public.queue_validity_backfill(device)` (owner only) queues the window for everyone MyFitDesk
      put on a device, one time, for people created before 0132; asking twice merges.
    - **A member with no membership is refused at the door from the moment they are created.** That is the
      strict rule, and it changes the earlier test flow: enrolling someone with no plan no longer lets them in.
    - **Known limits:** the device keeps one window per person, so two terms with a gap between them (for
      example two groups) leave the gap open; a UPI renewal creates its term only when the payment is
      confirmed, so the door moves then; nothing re-sends the window at midnight (the device enforces the dates
      it was given); a failed update leaves the device on the older window until the next change or a backfill;
      the row blanks any card number, so card assignment will need to carry `CardNo` when it is built.
    - **Tests:** `node scripts/test-biometric-enrollment-db.mjs` (92) now has 9 checks for 0132: the window for
      no history, current, paid in advance, last day, ended yesterday, future start, frozen, cancelled/expired/
      deleted; the date format and hostile names; creation with the window; sell, renew in advance, merge,
      in-flight, freeze, unfreeze, cancel, rollback delete; a term before the person exists; IDs it must not
      touch; the retry and 30-day wait; closed functions and the backfill. Mutation-tested: excluding the last
      day, letting a frozen term in, and dropping the start date each fail the suite.
    - **Apply:** paste `supabase/apply/0132_combined.sql` in the SQL Editor of dev (then prod when 0121-0131 are
      there), then `supabase/apply/0132_verify.sql` (one PASS/FAIL table). Then, as the owner, run the backfill
      once for the test device: `select public.queue_validity_backfill('<device id>')`. Real members such as `145`
      (an ID from the device, not allocated by MyFitDesk) are never touched. Not yet run against the real dev
      database or the device through the relay.
- **Test users on the device (register, cleanup list).** Rule: test PINs are a serial,
  never random. Take the highest PIN in this table plus 1, and add the new row here
  *before* running the script. Real users are far below 9900; the app refuses deletes for
  PINs below 9900 (see the delete test).
  | PINs | What | Status |
  |---|---|---|
  | 9960, 9961 | `user_ext` / `DATA UPDATE user` test | delete on device |
  | 9970–9978 | `Expires`, `valid`/`VaildCount`/`Valid`, eBioServer `DATA USER` tests | delete on device |
  | 9980, 9981, 9982 | date-shape test, then the `Valid` / `Valid_Info` retest above | delete on device |
  | 9990–9997 | field-name shotgun | delete on device |
  | 9950, 9951 | delete-scope test | deleted by the test itself |
  | 9998, 9999 | earlier Phase 0 probes | deleted (the doc also lists 9997 as deleted; it is in the 9990–9997 row above, so check it on the device) |
  | 9983 | `ValidInfo=2026091320261026` (dates 2026-09-13 → 2026-10-26) | delete on device |
  | 9984 | `ExpiredTime=2026-12-31 23:59:59` as a USERINFO field (dates 2026-10-24 → 2026-12-31) | delete on device |
  | 9985 | `ExpiredTime=2026-10-24` (date only) as a USERINFO field (dates 2026-10-24 → 2026-12-31) | delete on device |
  | 9986 | `ExpiredTime=2026-10-24` + `Expires=1` as USERINFO fields (dates 2026-10-24 → 2026-12-31) | delete on device |
  | 139 | existing user (name "P", Grp=100 from the earlier block test), not created by us. Updated 2026-10-24 with `ExpiredTime=2026-10-24` + `Expires=1`; `EndDatetime` went 20261025 → 20261231. The same fields sent with `DATA UPDATE user` (lower case) on 139 were refused, `Return=-1004`, and 139 was left unchanged. Then `UserTimeType=1` over `DATA UPDATE USERINFO`: `Return=0`, not echoed back, dates unchanged (option on the device not yet reported). Then a separate `DATA UPDATE USER_VALID_TIME PIN=139 StartDatetime=… EndDatetime=… UserTimeType=1` (`--raw-write`): refused, `Return=-1004`, 139 unchanged. Then `TimeType=1` and `DateType=1` over `DATA UPDATE USERINFO`: each `Return=0`, not echoed back, dates unchanged (option on the device not yet reported for either). Then `Grp` changed 100 → 1 (readback confirms) together with `ExpiredType=1`: `Return=0`, `ExpiredType` not echoed back (option not yet reported) | keep; restore the end date if it matters |
  | 9987 | same fields as 9986 but the verb `DATA UPDATE user` (lower case) instead of `USERINFO`. Refused with `Return=-1004`, user not created (reconfirms the earlier `DATA UPDATE user` result) | nothing to delete |
  | 9988 | AC mode: `DATA UPDATE user … Pin=9988 … StartTime/EndTime` (AC user table, dates 20261024 → 20261231). **Held the owner's face; deleted by the 10-25 00:05 delete test, which also removed that face.** **Recreated 2026-10-25 12:18** at the owner's request (`group=1`, dates 0/0, `userauthorize` row, `disable=0`, uid=4) so the owner can enrol the face again on the device menu. **Do not delete 9988 while it holds the owner's face.** | keep until the owner says otherwise |
  | 9989 | AC mode, **created on the device's own menu by the owner** (face enrolled there), to compare its stored `user` row with 9988's | delete on device |
  | 9990 | AC mode: created from MyFitDesk's side with `DATA UPDATE user` + `userauthorize`, then `ENROLL_FP` / `ENROLL_BIO`, then deleted, to find the AC enrol and delete commands | delete on device if the delete test did not remove it |
  | 9991, 9992 | AC mode, 2026-10-25: created with `DATA UPDATE user` + `userauthorize` (group 1) for the remote-enrol tests; remote enrol answered `0` but kept no face (the hand-back did not exist yet) | delete on device |
  | 9993 | AC mode, 2026-10-25: remote enrol, then the template handed back with `DATA UPDATE biodata` by a probe script | **deleted** 2026-10-25 12:58 with the owner's agreement, so the same face could be enrolled on 9994 without a duplicate refusal |
  | 9994 | AC mode, 2026-10-25: created, authorized and face-enrolled remotely through the real relay code; **holds the owner's working face (verified `event=3`)** | keep; do not delete without telling the owner it takes the face with it |
  | 9989 (update) | holds a fingerprint (same finger as `ZZ84748A`); name rewritten to `FingerTest2` and dates tested 2026-10-25, back to 0/0 | delete on device |
  | ZZ84748A | letter-ID test user (ZZ-shape allowed by the probe), **holds the owner's fingerprint** (remote capture + `templatev10` hand-back); date tests 2026-10-25, back to 0/0; name `FingerTest` | keep; do not delete without telling the owner it takes the fingerprint with it |
  | ZZ12A, ZZ123A, ZZ1234A, 99000001 | letter/long-ID tests, no biometric | delete on device |
  **Next free test PIN: 9995.**
- Legal review of the privacy policy, gym terms and member notice before
  Phase 4.
- Cloudflare plan and limits. Confirm the current free-plan limits for Workers
  and Durable Objects before building the front desk (P1-d).
- ~~Whether Phase 1 also needs an AdminMyFitdesk migration~~: yes, done as
  `1034` and `1035`.

## The front desk (Cloudflare relay design)

Devices can't be reached from the internet: they sit behind the gym's router,
so they must poll. The relay at `push.myfitdesk.app` answers routine traffic
itself, and the app on Vercel only runs for real events. Without this,
polling alone would eat the Vercel Hobby Fluid Active CPU allowance (4 h/month):

| Polling setup | Vercel calls per device | Rough CPU |
| --- | --- | --- |
| Every 60s, no front desk | about 1,440/day | 5–10 min/month |
| Every 10s, no front desk | about 8,600/day | 30–60 min/month |
| With the front desk | punches plus commands only, e.g. ~200/day, none when closed | about 1–2 min/month |

These are estimates. Measure after Phase 1 with
`vercel api /v2/usage` (see "Vercel Fluid Active CPU audit" in CLAUDE.md).

| Device request | Handled by | Reaches Vercel |
| --- | --- | --- |
| Poll, no work flagged (~99% of traffic) | Worker answers `OK` | no |
| Poll, work flagged | forwarded; the app returns one command | yes |
| Punch (`ATTLOG`) | biometric lines dropped, then forwarded | yes, once per punch |
| Command result (`devicecmd`) | forwarded; the app's reply carries "more work: yes/no", and the Worker updates the flag | yes |
| Handshake | Worker answers with the fixed option block | no |
| Biometric upload | dropped. In Phase 4, forwarded only for opted-in gyms | no (yes in Phase 4) |
| Junk | refused | no |

- **Per-device state:** one Cloudflare Durable Object per serial, holding
  `hasWork` and `lastSeen`. Workers KV is not suitable here, because its writes
  take up to about 60s to propagate. The source of truth stays in Supabase.
- **Raising the flag:** when the app queues a command, it calls a
  secret-protected Worker endpoint saying "serial X has work". The next poll
  (5–10s with a short `Delay`) picks it up.
- **`last_seen`:** the Worker records it on every request. The app reads it
  when needed (device status), or the Worker reports it on forwarded calls.
- **Costs:** the Cloudflare free plan allows about 100k requests/day across the
  account, which is roughly 11 devices polling every 10s. The paid Workers plan
  (about $5/month at 2026 prices) covers hundreds of gyms.

## The front desk: built and running on dev (2026-10-22, 0128)

**What it does.** The relay answers a device's routine check-in ("anything for me?") itself with `OK`
and only forwards one to the app when there is work for that device, plus once a minute as a heartbeat
(so the app still sees the device online and attendance coverage keeps moving). With routine check-ins
free, the receiver tells a device that arrives through the relay to check in every few seconds (the relay
puts the number, 1 to 30, in the `x-essl-front-desk` header: 2 when it holds check-ins open, 3 when it does
not; reached any other way, or with anything else in the header, it stays 60).

**Holding a check-in open (the event-driven part).** The relay does not answer an idle check-in at once. The
desk parks it and answers the instant the app signals that a command was queued, so the command reaches the
device in well under a second, and the device asks far less often because each question lasts several
seconds. A parked check-in ends after the device's hold, or when the once-a-minute heartbeat is due,
whichever is first. How long this firmware waits for an answer is not known, so the hold is **self-tuning per
device**: it starts at 10 s (`HOLD_START_MS`), grows by 2 s after 10 holds in a row that the device sat
through, up to `HOLD_SECONDS` (30 in `wrangler.toml`; `0` turns holding off), and drops to 60% of how long the
device waited the moment it comes back while its previous check-in is still parked (it gave up). The learned
value is stored with the device's desk.

**Parts.**
- `workers/essl-relay/src/desk.ts`: `DeviceDesk`, one Durable Object per serial (SQLite-backed so the
  free plan allows it) holding `hasWork`, a `version` and the device's learned `hold`. No Cloudflare import, so it runs under Node
  in the tests. `hasWork` is set by a signal or by a device's command result, cleared when a forwarded
  check-in comes back `OK` with no newer signal (the version stops a signal that lands mid-answer being
  lost) and stays set while the app keeps handing over commands (`C:…` replies).
- `workers/essl-relay/src/index.ts`: routine `getrequest` polls go through the desk; everything else
  (punches, handshakes, results, other uploads) is forwarded as before. If the desk cannot be reached the
  check-in is forwarded, never dropped. `POST /_desk/signal` with header `x-desk-secret` raises the flag;
  it returns 404 unless `DESK` and `DESK_SECRET` are configured, compares the secret in constant time and
  only accepts a valid serial.
- **0128** `app.signal_device_desk()`: an after-insert trigger on `biometric_device_commands`. For every
  queued command it posts `{"serial": …}` to `<essl_desk_url>/_desk/signal` through `pg_net`, secret from
  Vault (`essl_desk_secret`). Best effort: with the secrets missing, pg_net absent or the relay down it does
  nothing and never fails the insert, and the heartbeat hands the command over as slowly as before.
  Doing it in the database covers every way a command is queued.
- Receiver: `pollSecondsFor()` reads the interval from the `x-essl-front-desk` header (1 to 30, else 60).

**Deploy (owner).**
1. Make one secret and use the same value in both places:
   `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`.
2. From `workers/essl-relay`: `npx wrangler secret put DESK_SECRET`, then `npx wrangler deploy` (the Durable Object
   migration `v1` creates `DeviceDesk`).
3. Dev SQL Editor: `select vault.create_secret('<secret>', 'essl_desk_secret');` and
   `select vault.create_secret('https://push.myfitdesk.app', 'essl_desk_url');`. To change one later use
   `vault.update_secret`, not a second `create_secret`.
4. Apply `supabase/apply/0128_combined.sql`, run `supabase/apply/0128_verify.sql` (the last two rows need step 3).
5. **Restart the device.** The new `Delay` is only read at its handshake. To change the hold ceiling later edit `HOLD_SECONDS` in `wrangler.toml` and `npx wrangler deploy`.

**Cost.** With holding, a device asks about once per hold plus the 2 s pause: roughly 8,000 check-ins a day
at a 10 s hold and 2,700 at 30 s (each a Worker request and a Durable Object request), against 28,800 at a plain
3 s. A held check-in keeps the device's Durable Object active, billed by duration (about 0.125 GB x the time
held): near 10,000 GB-s a day per device. The Workers Paid plan ($5 a month) includes 400,000 GB-s a month, about
one device; each further device is roughly $4 a month. The free plan's daily allowance covers about one device.
A device offline costs nothing. With `HOLD_SECONDS = "0"` it falls back to the plain 3 s mode.

**Measured on the real device (2026-10-22, ZAM70-NF24HA-Ver3.3.11, `NYU7252101091`, dev).** Relay deployed at
07:12 UTC (12:42 IST) with `HOLD_SECONDS = "30"`; 0128 applied to dev and verified (7/7 PASS); device restarted at
07:14 UTC. Read from `npx wrangler tail --format json` (each internal desk call also appears as its own line, so
count only the `/iclock/` lines) and `vercel logs`:
- **The device sits through held check-ins.** The hold grew by itself from 10 s to 14 s and then 16 s over about 40
  minutes without the device giving up; it asks again 0.4 to 1.7 s after each answer (so it does not wait the
  full `Delay=2`; do not rely on the pause being 2 s).
- **Enroll face now starts at once.** The signal reached the desk at 07:20:30.2 UTC and the held check-in was
  answered with the command at about 07:20:31.7 (about 1.5 s, most of it the call to the app to fetch the
  command). The device then took about 11 s to run it and report back, which we cannot shorten. The owner
  confirmed the face screen opened immediately.
- **A punch is not blocked by a held check-in.** An `ATTLOG` upload arrived at 12:55:57.5 IST, 10 s into a
  16 s hold, and was forwarded and accepted in 1.4 s. The device sends punches while a check-in is waiting.
  The owner's own punch time was not recorded, so the exact punch-to-arrival delay is not measured; the upload
  was on the relay about 10 s into an open hold, not at its end, which is what a blocked punch would look like.
- **Request rate.** An idle cycle is one held check-in plus a 0.4 to 1.7 s pause: about 5,700 Worker calls and
  5,700 Durable Object calls a day per device at a 14 s hold, about 2,800 at 30 s. Each call uses about 1 ms CPU.
  Only the once-a-minute heartbeat (and punches, results, commands) reaches Vercel.
- **Plan limit to remember.** The Cloudflare account is on the free plan. One device holding about 90% of the day
  uses roughly 10,000 of the free 13,000 GB-s a day of Durable Object duration, so the free plan covers **one
  device**. If the duration limit is hit the desk fails and the relay forwards every check-in to Vercel (the
  fail-open design), at a 0.4 to 1.7 s pause. **Move to Workers Paid before connecting a second device**, and
  check Cloudflare, Durable Objects, duration after a full day to confirm this estimate.

**Still not done in the test pass:** a second timed punch while idle; **Add member with Enroll face on** from
idle (expected 25 to 35 s end to end: read the users if not read recently, create the user, start the scan,
about 1.5 s to reach the device and about 11 s for the device to run each step); a punch right after an Enroll.

**Rolling back (nothing here is one-way).** Every step ends with a restart of the device, because the
check-in interval is only read at its handshake. Go as far down as you need:
1. *Stop holding, keep the front desk* (plain 3 s polling): `HOLD_SECONDS = "0"` in `workers/essl-relay/wrangler.toml`, then
   `npx wrangler deploy`.
2. *No front desk at all* (every check-in to the app, 60 s as before the desk existed): `FRONT_DESK = "off"`, deploy.
   The desk, its stored state and the secret stay where they are, unused.
3. *Remove the database signal*: run `supabase/apply/0128_rollback.sql`. It drops the trigger and function only;
   commands are queued exactly as before. The Vault secrets stay (the script shows how to delete them).
4. *Go back to the version before*: `npx wrangler rollback` in `workers/essl-relay` (or redeploy an earlier commit).
   Worker versions are separate from the app, so the app needs no change: it behaves as before when the
   `x-essl-front-desk` header is missing (60 s).
To use a different architecture later, steps 2 and 3 take the front desk out of the path completely; the app's
queue, the receiver and the panel never depended on it.

## Where to pick up (end of 2026-10-22)

State: **enrolling a face from MyFitDesk works on dev and starts at once** (owner-confirmed). The relay front desk and 0128 are live on dev. All of 0121 to 0128 are applied to dev; **none is applied to prod**, and the relay still points at dev (`UPSTREAM_ORIGIN` in `workers/essl-relay/wrangler.toml`).

Open, roughly in order:
1. Finish the test pass above (timed idle punch, Add member with Enroll face from idle, punch right after Enroll), then decide to keep the hold ceiling at 30 s or change it.
2. Check the Cloudflare Durable Objects duration after a full day; move to Workers Paid before a second device or gym.
3. Prod rollout: apply 0121 to 0128 and AdminMyFitdesk 1034/1035 to prod, point the relay at `https://www.myfitdesk.app`, and store prod's own `essl_desk_secret` and `essl_desk_url` in prod Vault. Roll-back switches are in "Rolling back" above.
4. Not built: a check-before-create guard (someone adding a user on the device within minutes of MyFitDesk allocating the same number); parsing `INFO` and a user-count check; reflecting a device-side delete (OPLOG 103) in the ledger; matching the device's 139 existing users to members by name; safe delete from the device; card enrollment; the relay's biometric content filter (P1-c); bundling `upsert_user` and the enroll command in one reply (untested on the device).
5. Unconfirmed one-off on dev: marking the probe-read IDs as `synced` (`update biometric_enrollment_ids set source = 'synced' where holder = 'unassigned' and source = 'discovered' and created_at >= '2026-10-22 05:15:00+00';`).
6. Admin app: reword the "Why" label on the device reason dialog (offered earlier, not done).

## Phase 1 status (2026-10-21)

Done and on `dev` (not yet committed at the time of writing):
- **0121** `biometric_devices` (serial unique across gyms, composite FKs to the gym's
  integration and branch, owner-only read while Smart Access is active, no client
  write policy), `biometric_unclaimed_devices` (no policy at all, capped at 500
  serials) and `biometric_device_checkin(serial, firmware, advance_coverage)`
  (service role only). It also narrows the `audit_biometric_integrations` trigger
  to status/enabled/name/activation changes, so polling writes no audit rows.
  Verify with `supabase/apply/0121_verify.sql` (16/16 PASS on dev).
- **1034** (AdminMyFitdesk): `admin_list_unclaimed_biometric_devices`,
  `admin_list_biometric_devices`, `admin_link_biometric_device`,
  `admin_update_biometric_device`, `admin_unlink_biometric_device`. **No admin
  screen yet**, and the functions cannot be called from the SQL Editor (no signed-in
  user, so "Not authorized"): until the screen exists, a serial is linked by inserting
  the `biometric_devices` row directly, which skips the admin audit entry.
- **Receiver** ingests ATTLOG for a linked device whose gym has Smart Access
  active (device enabled, integration enabled + verified, entitled). Punch times
  are read in the linked branch's timezone; state 0 = check in, 1 = check out,
  anything else (255 included) = unknown; `device_id` = serial; 1000 events per
  ingest call. Biometric lines are dropped by content before anything is
  logged. The log carries counts only, never enrollment IDs.
- **Unlinked or inactive devices get HTTP 503 for ATTLOG** so they keep their
  punches and resend after linking. Handshakes and polls are always answered
  normally. **Untested on the real device:** whether this firmware keeps
  retrying cleanly after repeated 503s. Check this first in step 5.
- **`last_successful_sync_at`** advances on command polls: each device records
  "covered until now minus 2 minutes", and the gym value is the minimum across its
  active devices, moved in steps of 10 minutes or more. A device that has never
  polled holds the gym value back. **When the relay's front desk answers polls
  itself, it must forward a heartbeat every few minutes, or coverage stops
  advancing.**
- `npm run test:smart-access` now also runs `scripts/test-biometric-devices-db.mjs`
  (24 checks on real Postgres: RLS, immutability, coverage across two devices,
  audit noise, ingestion through a linked device, the combined script
  re-applying cleanly, the verify script).

**Phase 1 items still PENDING** (decided 2026-10-21: Phase 2 starts anyway; these
stay open and block "Phase 1 verified", not Phase 2 code):

| # | Pending item | Needs | Notes |
| --- | --- | --- | --- |
| P1-a | **DONE 2026-10-22.** Deploy the relay to Cloudflare (`push.myfitdesk.app`) | Owner (Cloudflare + Vercel logins) | DNS has a `*` wildcard to Vercel; a Worker custom domain for `push` overrides it. Then `wrangler secret put VERCEL_PROTECTION_BYPASS` while upstream is dev, and turn off Always Use HTTPS for the name |
| P1-b | **DONE 2026-10-22** (`339dfa6`). Push `dev` so the new receiver is on `dev.myfitdesk.app` | Owner's go-ahead | The committed code is local only |
| P1-c | Relay biometric filter (drop `TMP=`/`BIOPHOTO=`/`Content=` lines by content). Still pending 2026-10-22: the deployed relay drops uploads by table name only | Code | The receiver already filters; this is the second layer. Redeploy the relay afterwards |
| P1-d | **BUILT AND RUNNING ON DEV 2026-10-22** (see "The front desk: built and running on dev"). Relay "front desk" (Durable Object flag, heartbeat to the app, held check-ins) | Code + owner (secret, Vault, deploy, restart the device); prod still needs the relay pointed at prod and Workers Paid | The heartbeat is forwarded once a minute so coverage keeps advancing |
| P1-e | **DONE 2026-10-22: 0123 and 1035 applied to dev and verified (12/12 PASS); admin app pushed to main.** Not yet clicked through as a signed-in admin. Admin screen: add a device to a gym, edit its serial with a reason, rename/move, disable, unlink, per-device history, and a list of devices waiting to be linked | Code (AdminMyFitdesk) + owner (apply 0123, 1035; deploy the admin app) | Until then, insert the `biometric_devices` row directly in the SQL Editor: the 1034 functions need a signed-in platform admin, and the Editor has no signed-in user, so they answer Not authorized |
| P1-f | Gym's read-only device list on the Smart Access page. Still pending 2026-10-22: the page shows the integration name only | Code | Owner-only, last seen |
| P1-g | Real-device check: link the test serial on dev (admin screen), point the device at `push.myfitdesk.app`, punch, see it in 9001's calendar; confirm the device retries cleanly after 503 | Owner + device | P1-a and P1-b are done, so this is unblocked |
| P1-h | 0121 + 1034, 0123 + 1035 (and 0122 once it is on dev) on prod | Owner approval | Checked 2026-10-22: prod has none of them. The relay's `UPSTREAM_ORIGIN` moves to `https://www.myfitdesk.app` only after the receiver reaches `main` |

Known limits: a serial is the only thing a device proves, so anyone who knows a
linked serial can post punches for it (the relay and, later, per-device secrets are
the mitigation). Every punch creates one `biometric_sync_jobs` row; add retention
if that grows.

## Phase 2 status (2026-10-22): enrollment IDs, the command queue and the Member Details panel

**2A (backend)** and **2B (Member Details panel)** are both written and tested.
**0122** is tested on Postgres (PGlite, 33 checks) but **not yet applied
anywhere**; until it is, the panel reads as empty and nothing breaks.

- **The ledger** (`biometric_enrollment_ids`) holds EVERY enrollment ID at a gym:
  who holds it (member / staff / nobody), where it came from (`allocated` by
  MyFitDesk, `manual` typed by an owner, `discovered` seen on the device), the
  device it was allocated for, and the status of the holder's face, fingerprint
  and card. An ID is never deleted or reused: unlinking a person does not remove
  them from the device. `biometric_device_users` records which devices are known
  to hold which ID. Existing member and staff mappings are backfilled, and
  triggers keep the ledger in step with both mapping tables from then on.
- **Allocation** (SUPERSEDED 2026-10-22 by 0125, see "The device decides a person's ID"; the app no longer calls it) (`allocate_biometric_enrollment(member, device)`): the lowest
  free number at or above the gym's `enrollment_id_floor` (default 1 since 0124, was 1001) that no
  ledger row holds, so a far-off manual ID such as 9001 does not push the
  numbering. Idempotent. Serialised per gym. Owner or staff of the member's branch.
- **How the ledger learns about users MyFitDesk did not create:** every ATTLOG
  upload calls `biometric_note_device_ids` with the IDs in it, recorded as
  `discovered`. So the allocator can never hand out an ID the device has already
  shown us. A device user who has never punched is still invisible. **Before the
  first real enroll, read the device's user list once (or enter its IDs by hand)
  and treat any gap as a risk.**
- **Devices are addressed by id, never by serial, in anything a gym user calls**
  (`allocate_biometric_enrollment(member, device_id)`,
  `queue_biometric_command(kind, device_id, member, finger)`), because staff cannot
  read `biometric_devices` and serials are the owner's. `list_member_devices(member)`
  returns the devices a person may use (id, label, branch, same-branch, online),
  never a serial: the owner sees every device of the gym, staff only their own
  branches', trainers and other gyms none. An unnamed device is labelled
  "Device " plus the last four characters of its serial.
- **The first enrollment on a device creates the user first.** When the ID was
  allocated by MyFitDesk and the device is not yet known to hold it,
  `queue_biometric_command` queues `upsert_user` before the enrollment (once, never
  duplicated), and the queue runs them in order (`order by created_at,
  device_cmd_id`, since both rows share a transaction timestamp). A manually
  typed ID is enrolled directly, because that person already exists on the device.
- **Command queue** (`queue_biometric_command`): kinds `info`, `query_user`,
  `upsert_user`, `enroll_face`, `enroll_fingerprint`. The command text is
  built inside the database from fixed templates (the shapes proven on the test
  device), from a validated ID and a name reduced to letters, digits, space and
  `.'-` (24 characters), so a member's name cannot add a field or a command. A
  client cannot supply command text. `upsert_user` blanks card, password and
  validity, so it is refused for any ID not allocated by MyFitDesk. **There is no
  delete kind yet:** deleting needs the before/after count check, which needs the
  format of the device's INFO reply. Queue an `info` command (owner only) and
  read `result_detail` of the finished row to capture it.
- **Delivery:** a poll from a linked, active device gets the oldest queued command
  as `C:<id>:<command>`; one outstanding command per device. A sent command the
  device never answers expires (10 minutes for enrollment, 2 for the rest) and
  the credential shows failed; a queued one expires after 24 hours. The device's
  `devicecmd` result closes the row (`Return=0` = success) and sets the
  credential to enrolled with a time. Polls still arrive at Vercel every 60
  seconds until the relay's front desk exists (P1-d), so an enrollment starts up
  to 60 seconds after the button is pressed.
- **Access:** members' ledger rows and commands are readable with the member
  (branch scope applies); staff, unassigned and discovered rows are the owner's;
  all reads need Smart Access active. Nothing is writable by a client directly.
  `npm run test:smart-access` runs the new `scripts/test-biometric-enrollment-db.mjs`.
- **Receiver:** a poll from a linked, active device now carries its queued
  command (`C:<id>:<command>`), `devicecmd` results close the row (a database
  error answers 503 so the device reports again), and every ATTLOG records the IDs
  it names in the ledger (best effort). A failure while claiming a command never
  breaks a poll. 36 receiver checks.

### 2B: the "Device enrollment" panel

`features/smart-access/components/DeviceEnrollmentSection.tsx`, on Member Details
above Attendance, shown only when Smart Access is active.

- **Face and fingerprint rows, icon-only buttons** (each carries its action as
  its accessible name and tooltip: Enroll, Re-enroll, Try again, Cancel); the
  words are the status line beside them: Not enrolled / Waiting for the device /
  **Go to the device** / Enrolled (since a date in the branch's timezone) / Didn't
  work. Card is not shown: card enrollment is untested (no test card).
- **Re-enroll asks first** (`ConfirmSheet`), because the enroll command overwrites
  what the device holds. A first enrollment, a retry and a cancel do not.
- **Cancel exists only while the command is still queued.** Once the device has
  it, it times out after 10 minutes instead.
- **A device picker appears only when the person can use more than one**; the
  default is the member's own branch's device (online first). An offline device
  gets a note that enrollment starts when it reconnects; a branch with no linked
  device says so and offers no buttons.
- **Trainers see where enrollment stands but get no buttons.** Owners and staff
  get them; the actions refuse a trainer, run the billing write guard, and
  rate-limit to 30 requests a minute per gym.
- **The panel keeps itself current:** while a credential is pending or at the
  device, it asks the server every 4 seconds (visible tab only, one request at a
  time) and stops when nothing is outstanding. The actions return the fresh
  panel, and **deliberately do not call `revalidatePath`**, which would re-render
  the whole member page on every poll.
- **Pure rules** (wording, who can act, polling, device choice, which database
  errors are shown to people) are in `enrollment-panel.ts`, tested by
  `scripts/test-enrollment-panel.mjs` (11 checks, mutation-checked). Raw API
  errors are never shown; only the database's own wording for the cases it words.
- **Verified in headless Chrome over CDP** against a throwaway preview page with a
  fake device (since deleted): press Enroll face, then Waiting for the device
  (with Cancel), Go to the device, Enrolled with the ID in the heading, with no
  reload; re-enroll opens the confirmation; no horizontal overflow at 390 or 1280
  px; no console errors. Icon buttons are the app's standard 38px (the shared
  `IconButton`), not 44px.
- **Not verified:** a signed-in session against a real database (placeholder
  Supabase credentials here), and anything against the real device.

**Still to do:** apply 0122 and verify it; point the device at the receiver and
run `info` and a test enroll on the real device (P1-a and P1-b first); a safe
delete (needs the INFO reply format); the "device rebuild" push (2.6); card
enrollment; the Edit Member field still lets an owner type an existing ID, which
the ledger records as `manual`.

Verified 2026-10-22 from outside, over plain HTTP on port 80 (what the device does):
`push.myfitdesk.app` resolves to Cloudflare; a handshake returns the option block (200);
a poll returns `OK`, which comes from the app through the bypass header (the relay forwards
polls); an ATTLOG upload from an unlinked serial is refused with 503, which only the new
receiver does. Cloudflare was not forcing HTTPS, so no rule was needed.
The relay was deployed with `wrangler deploy` and the bypass stored with
`wrangler secret put VERCEL_PROTECTION_BYPASS`. Redeploy after any change under
`workers/essl-relay`; when the receiver reaches `main`, set `UPSTREAM_ORIGIN` to
`https://www.myfitdesk.app` and delete the secret.

## Admin device screen and device history (2026-10-22)

The platform admin adds, edits and unlinks devices on **/admin/smart-access** in
AdminMyFitdesk, never through code. Each approved gym's card has a **Devices** block;
the page also lists **Devices waiting to be linked** (serials that called in but belong
to no gym, with a gym picker and "Link to gym").

- **Add device** (serial, branch, optional name, required reason): needs the gym's
  Smart Access request to be approved. The branch decides the timezone punches are
  read in.
- **Edit serial** (new serial, required reason): for a typo or a replacement unit.
  Refuses a serial any gym has linked. The old serial stops working at once (its
  punches get 503 and the unit keeps them), the new unit starts as never connected,
  commands still waiting for the old unit are cancelled and the member's enrollment
  status goes back, stored punches stay with the gym.
- **Name and branch**, **Disable / Enable** and **Unlink**, each with a required
  reason. Unlinking returns the serial to unknown.
- **History** per device, and per gym (including unlinked devices): what changed
  (from → to, branch names, not ids), why, who and when, newest first.
- **How history is kept (0123):** a trigger on `biometric_devices` writes a row for
  every link, unlink and change of serial, branch, status or name, so no path can
  skip it. The reason comes from the admin function through a transaction-local
  setting; a change made directly in the database is still recorded, marked
  "Changed directly in the database (no reason recorded)". Poll traffic (last seen,
  firmware, coverage) is not tracked. The table has no policy at all: only the
  admin functions (1035) read it.
- **A serial is locked against ordinary updates** (0123): it can change only inside
  `admin_change_biometric_device_serial`, which sets `app.allow_device_serial_change`
  for that one transaction. The gym and integration can never change.
- **Gym owners cannot see or change any of this**; the gym's own screens still show
  the serial read-only. The SQL Editor cannot call the admin functions (no signed-in
  user), which is why the screen exists.
- **Tests:** `scripts/test-biometric-device-history-db.mjs` (19 checks on real
  Postgres, in `npm run test:smart-access`; skips if the admin repo is not next to
  this one) and, in AdminMyFitdesk, `npm run test:smart-access-devices` (12 checks on
  the serial rules and history wording). Verified in headless Chrome against a
  throwaway preview page with a fake backend (34 checks: validation, disabled
  states, the exact payload each action sends, a server refusal shown in the dialog,
  history wording, no overflow at 390 and 1280 px). **Not verified:** a signed-in admin
  session against the real database.
- **To use it:** apply FitDeskApp 0123 (`supabase/apply/0123_combined.sql`), then
  AdminMyFitdesk 1035, then deploy the admin app. Check with
  `supabase/apply/0123_verify.sql`.

## Device IDs not linked to anyone (2026-10-22)

A person enrolled straight on the device (for example ID 9001) is on the device but not
in MyFitDesk. The first punch makes the receiver record the ID in the enrollment ledger
as **discovered / unassigned** (0122); unlinking a member also leaves their ID behind as
unassigned, because it is still on the device. Nothing used to show these.

- **Where:** **Smart Access** page (owner only), section **Device IDs not linked to
  anyone**, shown while the gym is active. Each row has the ID, where it came from
  ("Device 1091 reported this ID on 22 Oct 2026"), a "Face on file" mark when the ledger
  says so, a member search (name, phone or member ID, whole gym, only members who have
  no ID yet) and **Link to member**.
- **How it links:** it writes the same mapping row as the Edit Member field
  (`member_biometric_enrollments`), so the ledger follows through its existing trigger
  and the source stays "discovered". It uses a plain insert, never an upsert, so a member
  who already has an ID is refused rather than silently re-pointed. No migration.
- **Checks:** the action re-reads the ledger (the ID must still be unassigned), the
  member must belong to the gym and not be deleted, and the gym must be active.
- **What it does not do:** earlier punches under that ID are not added. The receiver
  counted them as `unknown_enrollment` job items without storing them, and the device
  has already dropped them. Storing unmatched punches so a later link can claim them is
  a possible follow-up. Nothing is sent to the device either.
- **Files:** `unassigned-ids.ts` (rows and wording, pure), `queries.ts`
  (`listUnassignedEnrollmentIds`), `actions.ts` (`searchMembersForEnrollment`,
  `linkUnassignedEnrollmentId`), `components/UnassignedEnrollmentIds.tsx`.
- **Tests:** `scripts/test-unassigned-ids.mjs` (8) and two more checks in
  `test-biometric-enrollment-db.mjs` (35 in all); both are in `npm run test:smart-access`.
  The list was also driven in headless Chrome at 390 and 1280 px against a fake backend
  (19 checks, since deleted): search, enabling the button, the exact call, success,
  a refusal staying on its row, no overflow. **Not verified:** a signed-in session
  against the real database.

## Enrolling from MyFitDesk without guessing a number (2026-10-22, migrations 0125 and 0126)

**The workflow (owner's, final):** add the member in MyFitDesk and enroll their face (or
fingerprint) from MyFitDesk, either on **Add member** or on the member's page. Nobody creates
the person on the device by hand.

**The trap this fixes.** MyFitDesk used to take the lowest number its ledger did not know and
tell the device to create that user. The ledger only knew people who had punched. The test
device holds about 139 users (PINs 1 to 138 plus extras), so a new member would have got PIN 1
and overwritten the person already there. A web-started enrollment has to send a number (the
device has no "assign the next one" command; `ENROLL_BIO` and `DATA UPDATE USERINFO` both
take a PIN), so the fix is to send the number the device itself would pick, the lowest unused
one, **after reading the device's whole user list**.

**What the device sends (captured 2026-10-22 on the test device, firmware ZAM70-NF24HA-Ver3.3.11).**
Operation-log lines, tab separated: `OPLOG <op> <admin> <time> <obj1> <obj2> <obj3> <obj4>`.
There is no `USER PIN=… Name=…` line when staff add someone in the menu.

| Event on the device | Line(s) seen | Notes |
| --- | --- | --- |
| Menu entered | `OPLOG 4 … 0 0 0 0` | names nobody (object 0) |
| User form opened or edited | `OPLOG 70 … <id> …` | appeared BEFORE the user was saved, twice. Not "created" |
| New user saved with a face | `OPLOG 30`, `101` and `68`, all `… <id> …`, same second | which of the three means "created" is unknown; any of them names the ID |
| User deleted | `OPLOG 103 … <id> …` | seen when Imran (9001) was deleted |
| **`DATA QUERY USERINFO` with no PIN** | one `USER PIN=… Name=… Pri=… Passwd=… Card=… Grp=… TZ=… Verify=… ViceCard=… StartDatetime=… EndDatetime=…` line per user, in OPERLOG uploads of up to 128 users, plus a separate upload of the fingerprint templates (dropped by content) | **returns every user the device holds** (139 on the test device). The command's own result (`Return=0`) arrives AFTER the uploads |
| `INFO` | the reply arrives in the command-result body (about 1.5 KB) | not parsed yet |

- A user with no face, fingerprint, card or password is not saved by this device.
- Events can reach us late: some uploads came minutes after the action, once the person left the menu.
- The device's own numbering for a new user looked like "lowest unused" (it offered 137 while 9001 existed).

**How it works now.**
1. **Reading the device (`sync_users`, migration 0126).** A new read-only command
   (`DATA QUERY USERINFO`). The receiver records every `USER PIN=…` line as a user the device
   holds (ledger source `synced`, and a `biometric_device_users` row for that device); the
   command completing successfully sets `biometric_devices.users_synced_at`. Owner or staff of
   the branch can queue it. Replies are recorded in batches of 500.
2. **Staying current.** After the read, anyone added on the device is learned from its
   operation log (codes 30, 68, 70, 101: `operLogIds`, source `discovered`) or a first punch, so
   the ledger keeps up without another read.
3. **Allocation is gated.** `queue_biometric_command` allocates a member's number (lowest free at
   or above `enrollment_id_floor`, default 1) only when the device was read and no read is
   outstanding. Otherwise it raises `55000`; `requestMemberEnrollment` then queues the read itself
   and answers with a notice ("Reading the users on the device first… starts by itself in about a
   minute"), not an error. The first enrollment on a device therefore takes about two polls.
4. **The panel retries by itself.** `DeviceEnrollmentSection` shows the credential as "Reading the
   device" and asks again every 20 seconds, up to 9 times, until the number is allocated and the
   command is queued (then the usual "Waiting for the device" / "Go to the device" / "Enrolled").
   The user is created on the device first (`upsert_user`, only ever for numbers MyFitDesk
   allocated), then the face scan starts.
5. **Add member** has the **Enroll face** and **Enroll fingerprint** switches again. After saving,
   `startEnrollment` (pure, tested) asks the default device for each one switched on; credentials
   that got the "reading" notice are handed to the success screen's panel to retry. Failures never
   block adding the member.
6. **Already on the device?** A member with no ID also sees numbers the device reported on its
   own (source `discovered` only, never the list read from it) with **This is {name}** to link
   one instead of enrolling again (`list_device_id_candidates`, `linkDeviceIdToMember`).
   The owner's list on the Smart Access page still shows every unlinked number.

7. **Reading ahead (0127).** When a member's panel opens with no number yet, it calls `prepare_device_for_enrollment`, which queues one `sync_users` read unless the device was read in the last 12 hours or one is already waiting. So the read is done before anyone presses enroll, and it never goes stale for long. The panel's retry is every 10 seconds (up to 18 times).

**Where the time goes.** The device only ever calls us; we cannot push to it. Every command waits for its next poll (4 to 60 seconds, it backs off when idle), then about 12 to 14 seconds for the device to run it and report back, and a first enrollment is up to three commands in a row (read the users, create the user, start the scan). The floor is the device's poll interval, not the web side. Getting to one or two seconds needs the "front desk" in the Cloudflare relay (it answers idle polls itself and only forwards when work is queued) plus a short `Delay`; that is built (0128 and `workers/essl-relay`, see "The front desk: built") and needs deploying.

**Residual risk, stated plainly.** Someone adding a user on the device within the few minutes
before its operation log reaches us, who is given the same number MyFitDesk allocates, would be
overwritten. A guard that queries the PIN before creating it (an extra poll per enrollment) is not
built. Expect that window to be small; if it matters, add the guard.

**One-off for dev.** The first read (a manual probe before 0126) recorded all 139 numbers as
`discovered`, so they would be offered as candidates. Fix once, in the dev SQL Editor:
`update biometric_enrollment_ids set source = 'synced' where holder = 'unassigned' and source = 'discovered' and created_at >= '2026-10-22 05:15:00+00';`

**Not done / open.** Which of 30 / 101 / 68 means "created" and what a rename sends; a deleted user
(103) is not removed from the ledger or unlinked; `INFO` is not parsed (a user-count cross-check);
matching the 139 people on the device to existing members by name is not built; 0125/0126 are not
applied to prod. Verified by the receiver, database and panel tests; the panel was driven in
headless Chrome against a fake backend. **Not verified:** the whole flow on the real device from a
signed-in session.

## Archive removes the member from the device (2026-10-23, migration 0130)

**Problem:** archiving a member (`members.deleted_at`) only hid them in MyFitDesk; their face stayed on the
device and still opened the door.

**What was found.** eSSL's "Web API Service" manual (eTimeTrackLite 11.10, API 1.3, the cloud software's SOAP
API, not the device protocol) lists `DeleteUser` (EmployeeCode + SerialNumber, one user) and `BlockUnblockUser`
(`IsBlock` true/false). It confirms two things already in this file: eSSL's own delete is a plain user delete,
and its "block" is the `Grp` change that does nothing on this attendance firmware (`Grp=100` tested 2026-10-22,
face still verified). It adds no new push field. Its other calls (`EnrollUserFP`, `EnrollUserFace`,
`GetCommandStatus`) are the same commands we already queue.

**What was built.**
- `app.biometric_member_archive_sync` is an `after update of deleted_at` trigger on `members`. On archive it
  queues `DATA DELETE USERINFO PIN=<id>` (new kind `delete_user`) for the member's mapped ID on every active
  device known to hold it (`biometric_device_users`), or, if none is known, the active devices of the member's
  branch. It also cancels any enroll or create command still waiting for that ID and puts the credential status
  back. On restore it cancels a delete the device has not collected. A trigger, not app code, so the web, the
  Android API, the admin app and a SQL fix all behave the same, and it commits with the archive. A fault in it
  is a `WARNING`, never a failed archive.
- Clients still cannot queue a delete (`queue_biometric_command` does not know the kind). Only the trigger
  writes one, and only for an ID the ledger still says that member holds (never a staff ID).
- A delete must not quietly lapse: it waits 30 days (other commands 24 hours), and one the device took but never
  answered within 2 minutes is asked again, up to 5 times, then expires.
- When the device confirms, `biometric_device_users` forgets the device. Once no device holds the ID, face,
  fingerprint and card are marked not enrolled. The ID stays with the member (history keeps its owner, the number
  is never reissued). A restored member is enrolled again from the same Member Details panel as a new one.
- Re-running an older combined script (0122, 0125, 0126) puts back that version of
  `queue_biometric_command` / `claim_next_biometric_command` / `complete_biometric_command` /
  `biometric_command_text` and its kind check, which would remove delete support. Run 0130 again after any of them.

**Scope proof before it goes anywhere.** `DATA DELETE USERINFO` has never been sent to the real device, and the
rule in this file is that it must be proven scoped first. `scripts/device-delete-user-test.mjs` does that with
two throwaway users (9950, 9951): it reads the device's whole user list, creates both, deletes only 9950, reads
the list again, and passes only if exactly 9950 went. On a pass it deletes 9951 too and checks the list is the
original. It can queue only those five command shapes, refuses a delete for any PIN below 9900, aborts before
writing if either test PIN exists, and never logs biometric lines. Its logic is proven against a simulated good
device and a wiping one by `scripts/test-device-delete-user.mjs`. **Status: not yet run on the real device, and
0130 is not applied to dev or prod.** Order: run the device test (device Cloud Server pointed at the laptop, port
8082), and only on a PASS apply `supabase/apply/0130_combined.sql`, then `0130_verify.sql`.

**Freeze is not covered and stays open (owner decision, 2026-10-23: keep pending).** Nothing sent over push has
blocked a face on this firmware, so a freeze does not touch the device. Options, in the order the owner was
offered them: (1) delete on freeze and re-enroll on unfreeze, which stores no biometrics but needs the member to
scan again; (2) try two untried values (`TZ` no-access, `Pri`), low odds; (3) store face templates so unfreeze is
automatic, which needs the privacy decision in Phase 4.

**Tests:** `scripts/test-biometric-enrollment-db.mjs` gained 13 checks for 0130 (PGlite; one mutation run removing the holder check
and the attempt cap together was caught), `scripts/test-device-delete-user.mjs` has 6.

## Audit findings, 2026-10-25: open work for other sessions

Full report: [docs/biometric-integration-audit.md](docs/biometric-integration-audit.md) (48 requirements: 12 Complete, 13 Partial,
13 Missing, 6 Defective, 4 Unverified). Audit only: no code was changed. Two defects were **reproduced** on a throwaway in-memory
Postgres built from the real migrations; the rest is from reading code and SQL. Nothing was checked against live databases or hardware,
so what is applied on dev or prod below is taken from this file. The Android app and the admin app's screens were not audited.

**Read these before touching enrollment, delete or attendance code. Each item is a task for a separate session; the IDs match the report.**

### P0: could delete or overwrite the wrong person, or allow unauthorised operations
- **P0-1 Device user IDs are treated as gym-wide, but PINs are local to each device.** `biometric_enrollment_ids` and
  `member_biometric_enrollments` are keyed `(integration, enrollment_id)`; `biometric_device_users` only records that a device "holds"
  an ID. Reproduced: Alice (Branch 1) on PIN 5, and a different person Bob on Branch 2's device PIN 5 (learned by a normal user-list read).
  Archiving Alice queued `DATA DELETE USERINFO PIN=5` for **both** devices (deletes Bob), and Bob's punch on that device was ingested as
  Alice's attendance (`member_attendance_events` has no branch or device-to-member resolution). The 0130 fallback ("no device known to hold
  it, so every active device of the member's branch") is unsafe for the same reason, and a test asserts it
  (`test-biometric-enrollment-db.mjs` line ~1108). Fix direction: identify users by `(device, PIN)`, delete only on a device with a confirmed row
  for that exact member, drop the fallback, and resolve punches by device and PIN.
- **P0-2 Enrolling an existing member on a second device does not read that device first.** The "read the device's users first" gate in
  `queue_biometric_command` (0126:163-172) applies only when the member has no ID yet. Reproduced: Alice has ID 1 from Device 1; enrolling her on
  never-read Device 2 queued `DATA UPDATE USERINFO PIN=1 Name=Alice One …` then `ENROLL_BIO … PIN=1 … OVERWRITE=1`, overwriting whoever holds PIN 1
  there. Also: `sync_users` can be marked "read" (0126:278) even if recording the list failed, because the receiver swallows
  `noteIds` errors and answers OK (`adms-receiver.ts:280-292`). Fix direction: before any create or overwrite, require a fresh complete read of
  that device and a count match against `INFO`, and check the PIN before creating it.
- **P0-3 The device endpoint trusts the serial number alone.** Anyone who knows a linked serial can forge punches, claim queued commands (they
  carry PINs and short names), post fake command results (a fake `sync_users` success unlocks allocation), or POST `type=BioData` so the relay
  hands an attacker-chosen template and PIN to the real device (`workers/essl-relay/src/index.ts:131-141`; no check that the serial is linked, an
  enroll is outstanding, or the PIN matches). No rate limiting on the relay or `/iclock`; any valid-looking serial creates a Durable Object
  and can hold a request up to 30 s, and the relay fails open to Vercel. Fix direction: per-device secret or allow-list at the relay, restrict
  the hand-back, rate limits.
- **P0-4 Uncommitted work.** The AC Push handlers (`adms-protocol.ts`, `adms-receiver.ts`, relay `index.ts`/`desk.ts`) and the **untracked
  migration `0130`** with its apply/verify scripts exist only in the working tree at audit time. Commit them before more device code is written.

### P1: core workflow unreliable or absent
- **P1-1 Dialect.** The test unit is now in AC Push mode, but the queue still builds T&A commands (`DATA UPDATE USERINFO`, `DATA DELETE USERINFO`,
  `ENROLL_FP`), which this file records as not working in AC mode. There is no stored per-device dialect. Needed: dialect column, AC builders
  (user, `userauthorize`, `DATA DELETE user`, biodata), and a presence check before marking `enrolled`.
- **"Enrolled" means the command returned 0.** In AC mode a remote capture returns 0 but the device keeps nothing unless the relay hands the
  template back (held in memory for 120 s). A lost hand-back shows Enrolled with no face.
- **P1-2 Door control (Phase 3) is not built.** `resolveDeviceAccess` (`sync-plan.ts:14`) matches the rule "blocked from the day after `end_date`", but
  `liveAccessSync` is false, `/api/integrations/essl/sync*` answers 501, and nothing runs on sell, renew, cancel, freeze, unfreeze or expiry. No
  expiry job exists. Needs a hardware test of the end-date boundary (AC `endtime` was proven only with a past date) and offline behaviour.
- **P1-3 Replacement.** Re-enroll is `OVERWRITE=1` in place. Whether the old face survives a failed capture on the device is unknown
  (hardware test). MyFitDesk keeps `enrolled` + `retry_failed_at` (0129), but there is no "replacement succeeded, not reconciled" state and no
  reconcile after a timeout (the command is marked failed after 10 minutes even if the device succeeded).
- **P1-4 Capabilities.** Device model, manufacturer and face/fingerprint/card support are not stored and `INFO` is never parsed; the panel always
  offers face and fingerprint; card enrollment does not exist.
- **P1-5 Delete.** The promised `INFO` before/after count guard is not built. There is no owner-initiated delete of one modality or one identity,
  only the archive trigger.
- **P1-6 Branch changes.** Per-device credential status does not exist (face/fingerprint status is one value per gym-wide ID). `transferMemberToBranch`
  (`members/actions.ts:328`) has no device hook, so the old branch's device still opens. `admin_unlink_biometric_device` does not cancel queued
  commands or clear `biometric_device_users` (only a serial change cancels commands).
- **P1-7 Production.** 0121–0130 and AdminMyFitdesk 1034/1035 are not on prod (per this file); the relay's `UPSTREAM_ORIGIN` is dev.

### P2 / P3
Unlink leaves the biometric on the device and a later link of that ID to another member inherits the face (`linkUnassignedEnrollmentId`).
Device-side deletions (OPLOG 103) are not reflected. Gym-facing device list and offline alerts (P1-f above) are not built. `describeUploadLines`
logs `PIN=` and `Name=` of device users (`adms-protocol.ts:194`, used at `adms-receiver.ts:144`), which contradicts "counts only" in this file.
Command completion is not audited. The face JPEG saved as a profile picture is not tied to the device that sent it. P3: card enrollment, closure days,
USB backup reminder, `biometric_sync_jobs` pruning.

### Open questions for the owner (they change the design)
Which push mode is the production standard (T&A or AC); whether an enrollment ID may be shared across a member's devices or must be device-local;
whether freeze and cancel block the door like expiry; whether the rule uses `end_date` only or also the gym's grace days; whether replacement may
rely on the Phase 4 opt-in template backup; which other device makes are in scope; whether the Android app should expose enrollment.

### Hardware or runtime tests still needed
Failed or timed-out re-enroll leaves the old face and fingerprint working; end-date boundary and offline expiry in AC mode; fingerprint and the whole
app flow in AC mode; `DATA DELETE user` in AC mode; a signed-in click-through of the admin device screen; confirming which migrations are applied on dev and prod.

## Plan for live eSSL

Each phase ships on its own and is verified on the test device before the next
one starts.

**Phase 1: attendance live, no commands** (code done. As of 2026-10-22, P1-a, P1-b and P1-e are done; P1-c, P1-d, P1-f, P1-g and P1-h are pending. See "Phase 1 status")
1. **Migration (`0121`, once confirmed free): `biometric_devices`.**
   - Columns: serial (unique across gyms), integration and organization
     (composite FK, like 0113), branch (timezone source), label, firmware,
     status, first/last seen.
   - Writes go only through platform-admin RPCs (AdminMyFitdesk). Gym members
     get read-only access, through RLS gated on `smart_access_active()`.
   - Unlinked serials that call in are recorded as **unclaimed**, visible only
     to the admin, and their data is never ingested.
2. **Receiver** (`src/app/iclock/[...path]/route.ts`):
   - Resolve serial → device → integration.
   - Send ATTLOG through `ingest_biometric_attendance` with the service role:
     time read in the branch timezone, state 255 → `unknown`,
     `device_id` = serial, only while active.
   - Answer with the existing reply shapes.
   - **Drop any line carrying `TMP=`/`BIOPHOTO=`/`Content=`/photo fields by
     content**, before logging or anything else.
   - `last_successful_sync_at`: decide how to advance it. Options are the time
     of a poll with nothing buffered, or the latest punch time, since the device
     buffers while offline.
3. **Relay:** add the same content-based biometric filter, add the front desk
   (Durable Object flag), then deploy (see the receiver and relay section above).
4. **Admin UI (AdminMyFitdesk):** link, unlink and relabel a serial for a gym,
   and list unclaimed serials. **Gym UI:** the Smart Access page shows the
   device serial, read-only, with last seen.
5. **Verify:** the test device points at `push.myfitdesk.app`, and a punch
   appears in 9001's Attendance calendar on dev.

**Phase 2: enrollment from Member Details** (2026-10-22: items 1–3 and the
enroll half of 4 are written and tested; 0122 is not applied anywhere. Delete,
the INFO count check (5) and device rebuild (6) are not built. See "Phase 2
status")
1. **Readable enrollment IDs:** a numeric per-gym sequence (1, 2, 3… since 0124; plain numbers, never zero-padded, because a device may treat "0001" and "1" as different users),
   assigned by MyFitDesk. Existing manual IDs keep working.
2. **Command queue table:**
   - Columns: device, member, kind, payload, status (queued → sent →
     succeeded/failed/expired), device command id, result code, requested by,
     timestamps.
   - `getrequest` delivers the oldest queued command for that serial as
     `C:<id>:<cmd>`; `devicecmd` closes it by id.
   - Queuing a command raises the front-desk flag.
3. **Credential status per member** (face / fingerprint / card): enrolled,
   when, by whom, and the result. **Never** a template or photo, until Phase 4.
4. **Member Details:**
   - icon-only buttons to enroll, re-enroll and delete;
   - delete goes through `ConfirmSheet`;
   - the status reads "Go to the device", then Enrolled ✓ or Failed, as the
     device reports it;
   - the device also gets the member's ID and name (`DATA UPDATE USERINFO`) if
     it doesn't have them yet.
5. **Safety:**
   - Read `INFO` counts before and after every delete, and stop and flag if
     more than one record went.
   - Use only command shapes proven in "Device commands" (`Pin=` for
     BIODATA).
   - Never send `DATA DELETE USERINFO` until it is proven scoped on a test
     user. Run `scripts/device-delete-user-test.mjs` (it compares the whole user list
     before and after); see "Archive removes the member from the device".
6. **Device rebuild:** MyFitDesk can push every member (ID, name, end date) to
   a replacement device, and show a re-enroll list for the biometrics.

**Phase 3: door control**
1. Copy each member's membership end date to the device (`EndDatetime` in
   `YYYY-MM-DD HH:MM:SS`). This runs on sell, renew, cancel, freeze and unfreeze,
   plus a daily reconcile. Never driven by the gym's own billing state; a
   downgrade leaves the device as it is (see "Downgrade and the door").
2. Expiration mode: see "Still open". The gym setup guide must state the
   device-wide Expiration Rule ("Keep user, don't save T&A records", **never
   "Delete user"**).
3. Implement `applyAccess` in `provider.ts` and flip `liveAccessSync`.

**Phase 4: opt-in cloud backup of biometric templates**
1. **Settings → Smart Access → "Cloud face backup"**, off by default, owner
   only. Switching it on opens a dialog that states:
   - what is saved: face and fingerprint **templates**, encrypted; no photos;
   - what it is used for: only restoring this gym's own devices;
   - who can access it: nobody can view it. A restore is done by MyFitDesk
     support at the gym's request and logged;
   - when it is deleted.
   Two required ticks: "keep an encrypted backup as described" and "I have
   informed my members and obtained their consent". Cancel stores nothing.
2. **Record the consent:** who, when, the wording version. Switching it off
   deletes all of that gym's backups and confirms when done.
3. **Member exclusion:** an "Exclude from backup" toggle on Member Details.
   It deletes that member's backup and stops collecting it.
4. **Storage:** encrypted with a key separate from normal data, in a private
   store, scoped per gym and member. Every access goes to the audit logs on both
   sides. Templates only restore to the same eSSL model and algorithm version
   (face algorithm 40 on the test device).
5. **Collection:**
   - the relay forwards biometric uploads only for opted-in gyms;
   - existing faces can be fetched once with `DATA QUERY BIODATA`;
   - restore with `DATA UPDATE BIODATA`, which is untested and must be tested on
     a test user with counts first.
6. **Legal:** a privacy policy section, a gym-terms clause (the gym collects
   member consent), and a printable member notice. All of it needs a lawyer's
   review before launch.

**Later**
- Card enrollment, once a test card is available.
- A monthly owner reminder to take the device's own USB "User data" backup.
  That is USB → Download → User data on the device; it includes templates and
  stays with the gym.
- Gym closures/holidays, so those days aren't eligible.
- Devices without push still need the PC connector posting the contract above.

## Deploy and verify

1. Apply `supabase/migrations/0113_smart_access.sql` to dev, then prod (already done 2026-10-11 per the owner; confirm with `supabase/apply/0113_verify.sql`, a single PASS/FAIL table). If its two trigger rows fail, run `supabase/apply/0113_repair_tracking_trigger.sql`.
2. Apply AdminMyFitdesk `1032_smart_access_admin.sql` to the same projects. The verify script's "1032" rows then pass.
3. Deploy this repo (push to `dev`) and AdminMyFitdesk (`main`). Order doesn't matter: the old app never touches the new tables, and the new app degrades closed without them.
4. To test on dev: in `/admin/smart-access`, mark a package "Included" and put a test gym on it; request access as that gym's owner; approve; set Verified + Enabled; issue a token; then `curl` an event to `/api/webhooks/essl` for a mapped member and check their Attendance calendar.

Tests: `npm run test:smart-access`. That's 22 pure checks (calendar, stepper,
sync plan, validation) plus 30 database checks in PGlite (RLS isolation across gyms
and branches, entitlement, idempotent requests, atomic member creation, ingest
dedup and cross-tenant safety, downgrade preserving rows, the admin functions,
and the verify/repair scripts), several of them mutation-checked.

## Staff attendance (0115)

Staff punch on the same device. Their enrollment IDs live in
`staff_biometric_enrollments` (owner-managed), their punches in
`staff_attendance_events`, so member attendance and its percentages are never
touched. `ingest_biometric_attendance` resolves an ID to a member first, then to
a staff member. One ID belongs to one person at a gym (member or staff),
enforced by triggers in both directions. Every punch is kept with its exact
time. Owner reads all staff punches; a staff member or trainer reads only their
own (RLS). UI: Team Access → Edit (enrollment ID, owner only) and a "Staff
attendance" day view showing first check-in and last punch. No staff calendar or
percentages yet. Apply 0115 on dev, then confirm with a real session.

## Connection status: "connected" within seconds, "offline" within about 15 (0153, 29 Oct)

**The problem.** `list_member_devices(...).online` meant "the app recorded a check-in in the last 3 minutes". Since 28 Oct
the relay answers pings itself and the app hears from a device only once a minute, so an unplugged device kept showing
"Connected" for up to 3 minutes, and a returning one could take up to a minute to show.

**How it works now.**
- **Coming back:** after the relay has reported a device silent, the desk forgets when it last forwarded a check-in, so the
  device's very next check-in goes to the app at once. `biometric_device_checkin` treats a check-in from a device that was
  reported silent as a heartbeat whatever the 1-minute rule says, records `last_seen_at` and clears the report. The screen
  asks the device list every 2 s while the device is offline, so it shows within a few seconds of the device's first
  check-in.
- **Going quiet:** the relay's desk (one Durable Object per serial) is told about the device at most every 4 s (pings and
  uploads call `touch`; a check-in tells the desk by itself). It runs an alarm every 5 s while the device is talking. After
  `OFFLINE_AFTER_MS` (12 s) of silence it makes one signed `GET /iclock/getrequest?SN=...&mfd_presence=offline` to the app,
  which calls `biometric_device_report_offline` and sets `biometric_devices.offline_reported_at`. A check-in being held open
  counts as talking. The alarm then stops until the device is heard again, so an unplugged device costs nothing.
- **The rule:** connected = `last_seen_at` under 3 minutes old **and** `offline_reported_at` is null. If the report is lost
  or the relay is down, the old 3-minute rule still applies, so this can only show "offline" sooner, never hide a dead device.
- **Races:** the app ignores a report if the device checked in within the last 5 s (the report was decided before the device
  came back); the desk retries a failed report up to 4 times in all, then leaves it to the 3-minute rule.

**Deploying it.** Apply `supabase/apply/0153_combined.sql` (dev: applied 29 Oct, `0153_verify.sql` 9/9), deploy the app, then
`npx wrangler deploy` from `workers/essl-relay`. The app must be deployed first: until it is, the relay's report gets a 403
and the desk retries four times, then stops. No new secrets. The migration is safe to apply before either deploy.

**Cost.** Per connected device up to about 20k desk calls/day from touches plus about 17k alarms/day, on top of the Worker requests.
Cloudflare's free plan allows 100k Durable Object requests/day in total, so one or two devices fit; more need the paid plan.
Raise `TOUCH_EVERY_MS` (index.ts) and `OFFLINE_CHECK_MS` (desk.ts) together to trade speed for cost.

**Tested.** 61 relay checks (`npm run test:essl-relay`), 12 gateway checks (`test:adms`), and on dev inside a rolled-back
transaction: a report makes staff see "offline" at once; a check-in 30 s after the last one clears it and shows "online"; a
report for a device seen 2 s ago is ignored; with no report and 4 minutes of silence staff still see "offline"; a signed-in
user cannot call the report. **Not tested on the real device:** the relay deploy, the alarm firing in Cloudflare, and the
end-to-end time from unplugging to "Not responding".

### K90 Pro RFID expiry and renewal

Production migrations `0214` and `0215` add encrypted RFID capture for linked cardholders on configured K90 terminals. The relay preserves the card number as returned, including leading zeroes. Each card uses the enrollment's Vault key and its own authenticated encryption context. A user-list upload can contain several members. Only the pending enrollment can supply the card for that backup.

Each removal requires current card and fingerprint backups for the credentials enrolled, the current expiry decision, and a fresh, counted terminal inventory. On renewal the K90 recreates the user with the saved card, installs the saved fingerprint if present, and verifies the credentials by reading them back. Card-only enrollments skip the fingerprint step.

Physical acceptance is pending. For a controlled trial, use a spare membership on the actual device. Set its device, exact firmware and enrollment UUID in the private `app.k90_card_acceptance` table. Verify the original card and finger, exercise expiry and renewal, check the before/after inventories, and try both credentials again. After success, set `accepted_at` and clear `trial_enrollment` on that device/firmware row to enable other cardholders. An empty acceptance table enables backup capture only.

For a blocked card read, inspect the job status and error code without retrieving any credential. Relay codes `-4101` through `-4106` indicate, respectively, conflicting fields, another protected credential or privilege, unsupported encoding, missing field, blank card, or a zero card number. Confirm the card on the terminal and scan it again for the same enrollment if the terminal returns a blank or zero. The relay retries capture automatically.
