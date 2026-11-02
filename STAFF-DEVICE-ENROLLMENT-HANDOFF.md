> **Status, 2026-11-02 (read this first; the sections below are the original audit and some of it is now stale).**
> Built and committed on `dev`: step 1 (branch defaults from the header), step 2 (edit name and mobile), step 3
> (disable queues the guarded device removal; deleting someone still on a device is refused until it confirms; migration
> `0160`), step 4 (face and fingerprint enrolment for team members, Door access sheet; migration `0161`) and step 8
> (staff attendance calendar, reusing the member calendar). `0160` and `0161` are applied to **dev** and tested there
> in a rolled-back transaction. **Prod** already has Smart Access through `0159` (verified read-only); it still needs
> `0155`, `0160` and `0161`, bundled in `supabase/apply/0155_0160_0161_prod_combined.sql`.
> Decisions: owner-only; all active devices of the person's branch; face and fingerprint only; removal on disable is
> immediate; a team member has one branch (to work at two, register again with a different mobile or email).
> Not done: steps 5, 6, 7 (member fan-out, branch-move behaviour, face copy between devices), card/password for staff,
> Android support for the new actions, a browser pass of the new screens, and the real-device test (on prod, last).
> Correction: the section below that says prod is missing most of `0121`-`0156` is stale; it is not.
# Staff & multi-device Smart Access — audit and handoff

Written 2026-11-01 from a read-only audit (code and docs only). **Nothing here was run** against dev or prod,
and no migration or app code was changed. Claims marked *(unverified)* come from reading code and need a
real check. Read `SMART-ACCESS.md` and `AGENTS.md` (migration serials, `Select`/`DatePicker` rules, push to
`dev` only) first.

Check the next free migration serial before writing SQL. At audit time `0157` was the last assigned and
`0155`/`0156` were reserved or unapplied, so the next is probably `0158`.

---

## 1. Decisions the owner already made

1. **Invite and door access are two separate actions** on a team member. The invite (app login) works and is
   not to be changed. Door access (device enrollment) is its own explicit action: "Enable door access".
   Neither depends on the other. A person who has not accepted the invite can still be enrolled.
2. **Staff have no expiry.** Create the staff user on the device with no end date. Never send the membership
   date window (`0132`/`0137`/`0157`) to staff.
3. **Staff attendance stays as it is** (`staff_attendance_events`, works today).
4. **Branch is filled automatically.** The Add team member form must not ask for a branch. Staff and trainers
   are created in the branch currently selected in the header ("Adding to: <branch>"). Owners stay "All branches".
   The server must still check the branch belongs to the gym and is active.
5. **Staff list follows the selected branch**, plus owners.
6. Two-floor gyms: one branch can have two devices. Door access should default to **all active devices of the
   branch**, ticked, owner can untick.

Open question for the owner: can one staff member ever work at two branches? Today a staff record has one
`branch_id`.

---

## 2. What exists today (verified by reading)

**Add person** — `addTeamMember` in `src/app/dashboard/staff/actions.ts:205`. Fields: first name, last name,
mobile (required), email (optional), role, branch. Form: `AddTeamMemberForm.tsx` (branch is a `Select` with
placeholder "Pick a branch *", no default from the header).

**Edit** — `updateStaffMember` (`actions.ts:686`) changes only role, branch and the three payment
permissions. `EditStaffMemberSheet.tsx` / `EditStaffMemberForm.tsx`. **No way to edit first name, last name or
mobile** although `staff_memberships` has `first_name`, `last_name`, `phone_e164`, `email`.

**Device link today** — `StaffEnrollmentField.tsx` inside the Edit sheet. Owner-only
`link_staff_device_enrollment` (`0134`) links a person to a PIN that **already exists on the device and has
been read by MyFitDesk**. Someone must create the user and capture the face on the physical device by hand.
There is no remote create, face, fingerprint or card flow for staff.

**Disable / remove**
- `setTeamAccessStatus` (`actions.ts:408`) only flips `access_status`.
- `removeStaffMember` (`actions.ts:614`) deletes the `staff_memberships` row.
- Neither touches the device. A removed person's face stays and keeps opening the door.
- *(unverified)* `biometric_device_enrollments.staff_membership_id` references `staff_memberships` with
  `on delete restrict` (`0134`), so removing a staff member who has a device link probably **fails**. `0115`
  cascades the old `staff_biometric_enrollments` row, but not this one. Reproduce before fixing.

**Attendance** — `ingest_biometric_attendance` (`0134`) resolves `(device, PIN)` to a member, else a staff
member, and writes `staff_attendance_events` with `recorded_branch_id`. Works. Only a day view exists
(`StaffAttendanceSection.tsx`); no calendar or percentages.

---

## 3. Why staff enrollment is not just a new button

The queue is member-only. `public.queue_biometric_command(p_kind, p_device_id, p_member_id, p_finger_id)`
(latest version `0144`) loads a `members` row, uses `concat_ws(' ', first_name, last_name)` as the device
name, allocates a PIN through `allocate_biometric_enrollment(p_member_id, …)`, and inserts
`biometric_device_enrollments(member_id, …)` and `biometric_device_commands(member_id, …)`.

The dispatch core also joins `members` through `member_id`, so a command with `member_id` null is silently
skipped and never sent. Places seen (all in `0138`, redefined later in `0139`, `0146`, `0152`, `0157`; **the
live definition is the latest one, so copy from the newest migration or from the live database, not from
0138**):

- the cleanup that cancels commands for an unauthorized identity (`0138` ~L176–185)
- `prepare_biometric_handback` and `validate_biometric_handback` (`0138` ~L387–425)
- claim / dispatch (`claim_next_biometric_command`, `claim_biometric_command_batch`)
- completion (`complete_biometric_command…`; it also calls `app.queue_member_validity(v_cmd.member_id, …)`)
- `biometric_member_branch_sync`, the archive trigger, `queue_archived_device_removals` (member-specific by design)
- `app.biometric_existing_credential_target_ready(device, member)` and `biometric_write_inventory_allowed`
- card enrollment: `queue_card_enrollment(p_device_id, p_member_id)` (`0150`)

Changing these touches the path that member enrollment, face hand-back and guarded removal depend on. They were
proven against a real device. **Do not rewrite them from memory, and do not apply to prod without a dev device
test.**

Also unverified: that the device accepts a user created with no date window in AC Push mode. Member
enrollment suggests it does (the date window is sent separately by `set_validity`), but test it.

---

## 4. Recommended approach for the dispatch change

Prefer the **smallest change** that makes the existing functions treat a staff identity as a valid holder,
instead of cloning every function:

1. Add a staff queue entry point, e.g. `public.queue_staff_biometric_command(p_kind, p_device_id,
   p_staff_membership_id, p_finger_id)`. Owner-only at first (matches `link_staff_device_enrollment`). Mirror
   `queue_biometric_command` (`0144`): inventory readiness, device `writes_quarantined_at`, per-device
   `pg_advisory_xact_lock('essl-identity:'||device_id)`, PIN allocation per device, `upsert_user` then
   `authorize_user` then `enroll_*`.
2. Give staff PIN allocation its own function (the member one writes `member_biometric_enrollments`). The
   staff PIN must stay unique per device against `biometric_device_users` and `biometric_device_enrollments`.
3. Add `staff_membership_id` to `biometric_device_commands` (nullable, composite FK to `staff_memberships`)
   with a check that exactly one of `member_id` / `staff_membership_id` is set for commands that need a holder.
4. In each function in the list above, replace `join members m on m.id = e.member_id …` with a holder-aware
   condition: member path unchanged, plus a staff path that checks the staff row exists, is not disabled and
   (for branch-scoped staff) matches the device's branch. Keep the member path byte-identical.
5. Staff must **never** receive `set_validity` / date commands, and the validity reconcile and backfill must
   skip staff rows. Check `app.reconcile_biometric_validity`, `queue_validity_backfill`, `queue_member_validity`.
6. Staff face photos from the device must not be saved as a member profile picture (`extractFacePhotos` /
   `saveFacePhoto`, `src/app/iclock/[...path]/route.ts`).
7. Re-apply the unchanged member behavior by running the existing member verify scripts (`0135`–`0138`,
   `0144`, `0150`, `0152` verify files) after the new migration.

Migration rules: serial naming, `begin`/`commit` wrapper in `supabase/apply/NNNN_combined.sql`, a read-only
`NNNN_verify.sql` PASS/FAIL table, **both revokes** on every new function (`revoke … from public, anon`, then
grant to `authenticated`/`service_role`), `has_function_privilege` afterwards. Test as `authenticator` + `set
role` + `request.jwt.claims`, not as a superuser.

---

## 5. Build order

Each step is independent of the ones after it.

1. **Default the branch, drop the picker.** `AddTeamMemberForm.tsx`, `addTeamMember`. Read the branch from the
   session context; keep the server-side active-branch check. Filter the staff list in `page.tsx` by the
   selected branch plus owners.
2. **Edit name and mobile.** Add fields to the Edit sheet; a new action next to `updateStaffMember`. Reuse
   `toE164`, the same "mobile already has access to this gym" check as add (exclude the person being edited),
   `src/core/validation/limits.ts` bounds, `PhoneInputIN`. Leave email out (tied to the login).
   `updateStaffMember` must not clobber these fields; keep the existing owner and billing guards.
3. **Remove door access on disable and remove.** On `setTeamAccessStatus(disabled)` and `removeStaffMember`,
   unlink the staff identities and queue a guarded delete on each device that holds them, the same way member
   archive does (`delete_user` / `delete_authorization` with the before/after inventory proof, `0138`). On
   re-enable, do not restore silently; require the owner to enable door access again. Fix the `restrict`
   removal failure (see section 2) in the same change. Staff version of the archive trigger is needed because
   `biometric_member_archive_sync` is on `members`.
4. **Door access for staff** (the dispatch migration in section 4, then UI): a "Door access" card on the
   staff member's page. One row per device of the person's branch (ticked by default), status *Waiting for
   device / Ready to scan / Enrolled / Failed*, actions Face, Fingerprint, Card, and "Disable door access".
   Reuse the pieces of `DeviceEnrollmentSection.tsx`, `use-member-enrollment.ts`, `enrollment-panel.ts`
   rather than copying them; they are member-shaped, so introduce a holder type. Offline device: command waits.
   Keep the existing manual link as an "Already on the device? Link its ID" fallback.
5. **Member fan-out on multi-device branches.** New member should get the user and door permission on every
   active device of the branch. See section 6.
6. **Cross-branch and branch-move behavior.** See section 6.
7. **Face copy between devices.** See section 6.
8. **Staff attendance calendar**, only if the owner wants it.

---

## 6. Related findings from the same audit (not staff-specific)

- **Two branches, one device each.** Isolation is mostly enforced in the database (device `branch_id`, staff RLS
  by branch, `(device, PIN)` identity, branch-move trigger `biometric_member_branch_sync`).
  - Owner can enroll a member on a device of **another** branch: `pickDevice` in `enrollment-panel.ts:322`
    falls back to any device when the member's branch has none, and `list_member_devices` returns them all to
    owners. Add an explicit confirmation or restrict.
  - A branch move revokes at the old branch but **does not enroll on the new one**.
  - A member who uses both branches has no model (one `branch_id` per member).
- **Two floors, one branch, two devices.** A new member is created on **one** device only:
  `startEnrollment` (`src/features/smart-access/start-enrollment.ts`) calls `pickDevice`, which returns one.
  Fan-out of the user record and door permission (`upsert_user` + `authorize_user`, no capture needed) to all
  active devices of the branch is safe and reuses the queue. The date window then follows via the existing
  `0132` sync on every enrolled device. Add a per-device status row to the member panel.
- **Copying a face between devices (is it possible?).** Probably for face, **unproven**.
  - Proven: a device returns its template on request (`DATA QUERY BIODATA`), and after a remote capture the
    relay installs it back with `DATA UPDATE biodata … Tmp=…` on the **same** device (2026-10-25, face
    verified twice). The relay holds the template in memory only, at most 2 minutes
    (`workers/essl-relay/src/desk.ts` `putHandback`).
  - Not proven: installing a template captured on device A onto device B. Templates carry `MajorVer`/`MinorVer`;
    different model or firmware may reject it, and match quality needs a door test.
  - Policy: the 2-minute in-memory hold is the only existing exception. Anything longer or stored is the opt-in
    Phase 4 backup and an owner/legal (DPDP) decision.
  - Test plan: two dev devices of the same model and firmware. Enroll a test face on A, install the same
    template on B, confirm B verifies it and other users on B still work. If it fails, the member scans once per
    floor (today's behavior).
- **Rollout state is unconfirmed.** At last record, `0156` was not applied on dev, prod was missing most of
  `0121`–`0156`, and the relay's `UPSTREAM_ORIGIN` pointed at dev. Confirm with `supabase/apply/*_verify.sql`
  on each project before relying on any of this.

---

## 7. Questions to ask the owner before building

1. Can a staff member work at two branches? (decides whether `staff_memberships.branch_id` stays single.)
2. Should a person with an unaccepted invite be able to open the door? (assumed yes, since door access is its own action.)
3. For staff on a two-device branch: always all devices, or pick per person?
4. Staff enrollment: owner-only, or also branch staff? (the manual link is owner-only today.)
5. Card and password credentials for staff: in scope now, or face and fingerprint only? (card/password
   preservation tests are still deferred in `SMART-ACCESS.md`.)
6. Is a single scan per floor acceptable, or is the face copy required? (decides whether step 7 is worth it.)
7. When someone is disabled, should door access be removed immediately, or only after the owner confirms?

---

## 8. Verification checklist

- `tsc --noEmit`, `eslint`, `next build` clean; `npm test`.
- New verify script returns all PASS before the owner applies to dev, run first on a local Postgres replica
  with the Supabase-shaped shim (see `CLAUDE.md`, P1 section).
- Dev device, same firmware as before (`ZAM70-NF24HA-Ver3.3.11`, serial `NYU7252101091` in the docs): create a
  staff user with no dates, confirm the door opens at any date, confirm the punch lands in
  `staff_attendance_events`, confirm another person's face still verifies, then disable the staff member and
  confirm the user is removed and the before/after user counts match.
- Member enrollment and archive still work after the change (run the member verify scripts and one real
  enrollment).
- Signed-in browser pass for Add, Edit and the Door access card (never done for any of this).
