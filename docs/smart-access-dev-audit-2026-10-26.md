# Smart Access / eSSL: dev audit, 26 October 2026

## Scope and conclusion

Reviewed `SMART-ACCESS.md`, the previous `docs/biometric-integration-audit.md`, the current web receiver, Cloudflare relay, enrollment UI, and SQL through 0132. Queried **dev Supabase only**, project `pgedlnxuuelmtpmbkdwm`, using read-only transactions. Local HEAD and remote `dev` both resolved to `cade3510a67bb39df1b8151ffa5ff1993445adaf`.

The integration has progressed beyond the previous audit: AC-mode commands and membership-date propagation are implemented and present in dev. It is not yet ready for broader device use. The priority is to secure the device-facing path, fix device-specific identity and write guards, and verify actual enrollment completion before extending features.

Production and `main` are outside this audit. They should be considered only after development and dev acceptance tests are complete, as requested by the owner. No application code, remote data, device configuration, or deployment was changed by this audit. This report is the only new repository file.

## Verified dev state

Observed around 10:57 IST on 26 October:

| Item | Evidence |
|---|---|
| Migration features 0121–0132 | All are represented in dev. Their verification scripts produced 113 PASS / 114 checks; the remaining result is an outdated assertion described below. |
| 0131 AC commands | 12/12 checks PASS. |
| 0132 membership validity | 13/13 checks PASS. |
| 0128 relay signalling | 7/7 checks PASS, including existence of the required Vault configuration; secret values were not retrieved. |
| Device | One active registry entry, serial ending 1091, dialect `acc`, firmware `ZAM70-NF24HA-Ver3.3.11`. |
| Last device check-in | 25 October, 13:43:54 IST. This establishes lack of recent contact with dev, not whether the device is powered off or connected elsewhere. |
| Last completed user-list read | 22 October, 11:19:11 IST. Another `sync_users` command has been queued since 25 October, 16:03:53 IST, with zero attempts. |
| Attendance | 37 member attendance rows; newest event 25 October, 13:39:56 IST. |
| AC enrollment activity | Recorded successful user creation, authorization and face-enrollment responses on 25 October. Command success alone does not prove template installation. |
| Membership-date delivery | No `set_validity` command rows. No recorded AC user creation with a nonzero `StartTime`. The new membership-date flow therefore lacks end-to-end evidence in the retained dev queue. |
| Reconciliation | No cron job with an eSSL/biometric/access/validity name; no corresponding reconciliation implementation found in the repository. |

The failed 0130 check searches the function source for `kind = 'delete_user'`. Migration 0132 replaces this with `kind in ('delete_user', 'set_validity')`. The live function still retries deletes. This is a verification-script false alarm, **not a reason to reapply the old combined migration**, which would replace newer functions.

Focused local checks: enrollment database 92/92, ADMS receiver 74/74, relay 39/39 — **205 checks passed**. These use PGlite/mocks and do not prove hardware behavior. Some tests explicitly accept behavior the audit identifies as unsafe, so a green suite does not close the findings.

## What the older documentation gets wrong now

- The receiver is no longer observation-only and the relay/front desk is already implemented.
- 0122 is present in dev; statements saying it has not been applied anywhere are obsolete.
- 0130 and the AC handlers are committed; the old uncommitted-work finding is resolved for that implementation.
- 0131 supplies stored dialects and AC command builders. The old claim that the queue only speaks T&A is obsolete.
- 0132 adds membership dates on creation and subscription-change triggers covering sale, renewal, freeze, unfreeze, cancellation and date edits. “Door control is not built” is obsolete. It remains incomplete in coverage and recovery.
- Freeze/cancellation behavior and strict dates without grace are already embodied in 0132; the older open-question list does not reflect this.
- The legacy provider adapter still has `liveAccessSync: false` and the old sync endpoints remain scaffolding. That does not disable the separate database-driven command path.
- The blanket “never store a photo” wording conflicts with the later, owner-approved member-avatar exception. Template backup remains a separate, unbuilt opt-in feature.

References: `SMART-ACCESS.md:100`, `:209`, `:313`, `:921`, `:963`, `:1581`, `:1605`, `:1647`; `src/features/smart-access/provider.ts:37`.

## Remaining findings, in implementation order

### 1. Critical: the device-facing path trusts a serial number

The relay validates the serial's shape but does not authenticate the device. The receiver uses that serial to access service-role RPCs. The relay's shared secret protects `/_desk/signal`, not the device endpoints. The `x-essl-relay: 1` header is not authentication and the receiver does not enforce a trusted relay boundary.

The BioData path can hold and return a supplied template without first checking a linked device, a matching outstanding enrollment, or the expected PIN. Hand-back results are acknowledged locally and never update the application queue. No application-level rate limiting was found on these paths. External edge rules were not inspected.

**Next:** authenticate relay-to-app traffic, establish a device trust mechanism the firmware actually supports, restrict hand-back to an authorized enrollment attempt, and rate-limit before creating per-serial Durable Objects. A serial allow-list is useful containment but does not authenticate a known serial. Do not assume the device can send an arbitrary secret header without testing it.

Evidence: `workers/essl-relay/src/index.ts:130`, `:171`, `:211`; `src/app/iclock/[...path]/route.ts:134`; `src/features/smart-access/adms-receiver.ts:109`.

### 2. Critical: identity and attendance are still resolved gym-wide

The ledger associates a member with `(integration, enrollment_id)`. The device-user table records only that a device holds a PIN, not which person that PIN belongs to on that device. The latest archive trigger still deletes from every device holding the PIN and falls back to every active device in the member's branch if no holder is recorded. Attendance resolution still selects the member by integration and PIN, ignoring the originating device when choosing the person.

Two devices may independently use PIN 5 for different people. The earlier audit reproduced wrong deletion and attendance attribution; the relevant code remains in the latest migrations. Dev currently has only one registered device, so the live data cannot demonstrate the collision.

**Next:** introduce confirmed device-to-person mappings keyed by device and PIN, device-specific credential state, and device/branch snapshots for attendance. Remove the broad delete fallback. Treat ambiguous existing rows as unresolved rather than guessing ownership.

Evidence: `supabase/migrations/0122_biometric_enrollment_and_commands.sql:80`, `:119`; `0131_access_control_mode_commands.sql:490`; `0115_staff_attendance.sql:238`.

### 3. Critical: read-before-write is incomplete

In the current 0132 queue function, the user-list check runs only when the member has no enrollment ID. An existing member can be sent to another device without checking that device's PIN ownership. The UI similarly prepares a device only when the member lacks an ID.

The receiver catches errors saving uploaded user lists and acknowledges the upload. Separately, a successful `sync_users` response sets `users_synced_at`; no persisted batch-completeness/count check ties these together. An old timestamp alone is also insufficient for safe writes.

**Next:** require a fresh, completely persisted device inventory for every create/overwrite attempt, including existing members on a second device. Verify the expected PIN before changing it. Make an incomplete read remain incomplete.

Evidence: `0132_door_validity_dates.sql:367`; `adms-receiver.ts:224`, `:280`; `0131_access_control_mode_commands.sql:438`; `DeviceEnrollmentSection.tsx:116`.

### 4. High: “Enrolled” can be premature; replacement is not verified

The completion RPC marks a face enrolled when capture returns success. In AC mode the relay must also return the captured template. That hand-back is held only in memory, expires after two minutes, is removed when taken, and its result is swallowed by the relay. A lost or refused installation can therefore leave a green enrolled state without a usable face.

Migration 0129 preserves the application's old enrolled status on a failed replacement. It does not prove the previous credential survived on hardware. There is no timeout reconciliation against device presence.

**Next:** track capture, installation and verified presence separately, correlate the hand-back with the application attempt, and reconcile timeouts. Demonstrate failed/timed-out replacement preserving the old face/fingerprint on the test device.

Evidence: `0131_access_control_mode_commands.sql:382`, `:412`; `workers/essl-relay/src/desk.ts:92`, `:125`; relay `index.ts:211`.

### 5. High: membership-date propagation needs coverage and recovery

0132 is a useful foundation, but:

- Only `source = 'allocated'` IDs are updated. Manually linked/discovered existing device users are excluded. Dev has such linked members.
- Earliest start to latest end merges disjoint memberships into one window. A current term ending on the 26th and another starting on the 30th leaves the 27th–29th authorized.
- Failed queueing is only a warning; a refused update remains failed. Missing acknowledgements have bounded retries. There is no automatic desired-versus-applied reconciliation or owner-visible repair flow.
- Updating the user row blanks card/password fields. Supporting existing users must preserve their credentials rather than simply removing the source guard.
- The backfill RPC exists but is not exposed in an owner repair workflow. No recorded validity deliveries were present in dev at audit time.

**Next:** safely update existing device users, model contiguous access periods and future boundaries, record desired/applied state, and add idempotent reconciliation with visible failures. Specify what happens to a future gap if the device stays offline. Do not simply enable the legacy provider flag: connect any repair/sync UI to the real queue.

Evidence: `0132_door_validity_dates.sql:96`, `:130`, `:204`, `:284`, `:488`, `:541`.

### 6. High: delete and branch/device lifecycle work remains

The app has archive-driven deletion but no owner delete action per modality and no enforced before/after count or exact-presence guard. Member branch transfer does not remove access at the former branch. The live dev `admin_unlink_biometric_device` function deletes the registry entry without cancelling commands or clearing device holdings; the device tables have no corresponding identity-safe cleanup.

**Next:** build guarded deletes after the device identity fix, define transfer/move behavior, and cancel obsolete queued operations when unlinking a device. Reflect device-side deletions and audit command completion, not just queue insertion.

Evidence: `0131_access_control_mode_commands.sql:451`; `src/features/members/actions.ts:328`; live dev `admin_unlink_biometric_device(uuid,text)` definition.

### 7. Remaining product and operational work

- **Fingerprint in AC mode:** hardware notes report a working TYPE=1 capture/templatev10 path, but the product queue still rejects AC fingerprint enrollment and the relay parses face hand-back only. Implement this proven path after enrollment confirmation is fixed.
- **Capabilities:** store model/modality support and hide unsupported controls. The panel currently always offers face and fingerprint even though AC fingerprint is refused by the backend.
- **Privacy filtering:** generic relay uploads are still forwarded without the content-based biometric-line filter. The special BioData path removes its template, but does not replace a general filter. Preserve the explicit avatar exception.
- **Logging:** `describeUploadLines` and `entry.userIds` still expose names/PINs in diagnostic logs.
- **Owner operations:** add the read-only device list, last-seen/status, delivery failures and repair controls to Smart Access. Enrollment has an offline hint, but the connection page has no proper device inventory.
- **Later:** card enrollment with a test card, device rebuild/re-enrollment workflow, attendance closure days, sync-log retention, USB backup reminder, and the consented encrypted template-backup phase. These should not precede the critical fixes.

Evidence: `SMART-ACCESS.md:958`; `0131_access_control_mode_commands.sql:99`; `src/features/smart-access/adms-protocol.ts:499`; `DeviceEnrollmentSection.tsx:229`; relay `index.ts:204`; receiver `adms-receiver.ts:150`, `:288`; `src/app/dashboard/smart-access/page.tsx:121`.

## Recommended next milestone

**Safe enrollment and access on dev**:

1. Close unauthenticated command/attendance/hand-back paths.
2. Implement device-specific identity and complete read-before-write guards, with collision tests using two simulated devices.
3. Verify enrollment installation and replacement outcomes; then integrate AC fingerprint support and capability-aware controls.
4. Finish validity coverage/reconciliation and safe lifecycle handling.
5. Reconnect the isolated test device to the dev relay and demonstrate: enrollment → attendance → membership-date readback → expiry/future-start refusal → renewal restore → freeze/unfreeze → failed replacement → scoped archive deletion. Include offline/reconnect and midnight-boundary checks.

The immediate hardware prerequisite is restoring the test device's contact with dev and completing its pending read. Keep real-member writes and destructive tests out of this checkpoint until the identity and write guards are fixed. No device commands were sent by this audit.

Update the top of `SMART-ACCESS.md` with a current status summary and distinguish historical experiments from open work. Amend the obsolete 0130 verification assertion without reapplying historical migrations. Future schema changes belong in a new serial migration after checking both migrations and apply scripts; do not edit applied versions.
