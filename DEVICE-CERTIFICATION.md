# Device certification (design, 2026-10-28)

How MyFitDesk decides that a biometric device model is safe to hand to a customer.
Status: **design only. Nothing here is built or applied.** Written against the Smart Access
work in [SMART-ACCESS.md](SMART-ACCESS.md) (migrations 0113 to 0152).

## 1. Principle

A device is not "supported" because it is an eSSL, ZKTeco, Identix or Mars unit. It is supported
when a specific **(model, firmware, push dialect)** has passed a fixed test ladder and the results
are stored as data. The app enables a feature only from those stored results, never from a
model name. Unknown model or firmware means observe-only (attendance), and nothing is written to
the device.

## 2. What exists today (verified in the repo)

- Capabilities are **gates on `biometric_devices`**, each a `*_firmware` plus `*_verified_at`
  pair: `validity_update_*` (0137), `scoped_removal_*` (0138), `name_update_*` (0149),
  `batch_commands_*` (0152). Others are single flags: `fingerprint_enrollment_paused_at` (0147),
  `writes_quarantined_at` (0138), `inventory_verified_at` (0135), `push_dialect` (0131: `tna` or `ac`).
- A gate is open only when the stored firmware equals the device's current firmware
  (`queries.ts:81`). A firmware change therefore closes it automatically. Keep this behaviour.
- Gates are opened by hand-run per-serial SQL (`0146_enable_dev_firmware_date_sync.sql`,
  `0152_arm_batch_trial.sql`). Evidence lives as prose in SMART-ACCESS.md.
- Device tests are one-off scripts (`scripts/device-*-test.mjs`, `device-ac-explore.mjs`).
  `check-biometric-*-invariants.mjs` test Postgres logic only, not devices.
- `provider.ts` has one adapter. `adms-protocol.ts` holds both dialects, written against one device.
- Only the push transport exists. There is no path for a device that cannot push.

## 3. Gaps this design closes

1. A new model would need hand-written SQL per serial per feature. That does not scale.
2. No model identity. The system knows only serial and firmware.
3. No repeatable test. Results are not comparable between models.
4. No separation between "this model works" (certification) and "this install works" (site check).
5. Protocol code is not isolated per dialect, so a fix for one model can break another.

## 4. Design

### 4.1 Model identity
Record what the device reports on handshake and `INFO` (serial, firmware, push version,
`DeviceType`, user agent, feature flags such as `FaceFunOn`, `FingerFunOn`) as `reported_info jsonb`
on `biometric_devices`, and derive `model_key` (for example `zam70-nf24ha`) from it.
**Unverified:** whether the Orcus reports a usable model name. Step 0 of the first new-model trial
is capturing real traffic to find out. Do not design the key format until that is seen.

### 4.2 Capability catalogue
One fixed list, each with a risk class. The existing gates map onto it.

| Class | Capabilities |
| --- | --- |
| Observe | `heartbeat`, `info_parse`, `attendance_read`, `time_zone_ok`, `offline_replay`, `inventory_read` |
| Write, reversible | `user_create`, `name_update`, `door_authorize`, `face_enroll`, `fingerprint_enroll`, `card_enroll`, `batch_reply`, `busy_retry` |
| Write, can lose data | `validity_update`, `user_delete_scoped`, plus `preserves_face`, `preserves_fingerprint`, `preserves_card`, `preserves_password` (checked per update kind) |
| Safety | `duplicate_fingerprint_refused`, `survives_reboot`, `survives_power_cut` |

Rule: a "can lose data" capability is proven only together with its preservation checks.

### 4.3 Registry (proposed migration `0153`; re-check the number before allocating)
- `biometric_device_certifications (model_key, firmware, capability, status, run_id, evidence jsonb,
  tested_by, tested_at)`. `status` is `proven | failed | unsupported`. Absence means unproven.
  Platform-level, not tenant data: RLS on, no client policies, written only through admin RPCs
  (AdminMyFitdesk, next free number after 1035).
- `app.device_capability(p_device uuid, p_capability text) returns boolean`: true when the registry has
  `proven` for the device's `(model_key, current firmware)`, the device is not quarantined, and the
  device is active. Both revokes on the function, confirmed with `has_function_privilege`.
- Existing columns stay as **per-device overrides** and are OR-ed in, so nothing frozen is rewritten and
  Orcus keeps working. New code calls the function, never the columns.
- Backfill: write the Orcus rows from the evidence already in SMART-ACCESS.md (only what was proven on
  hardware; card and password preservation stay unproven).

### 4.4 Certification harness (`scripts/certify-device.mjs`)
Runs against a test gym, one device, one scratch member with a reserved id prefix. Resumable, and it
stops on any unexpected change in the device's user inventory. Each step records precondition,
command sent, device reply, a **read-back check** (inventory before and after) and, where hardware must
be observed, an operator prompt (door unlocked? face still works?). Reuse the current probe scripts as step bodies.

| Phase | Content | Can it change the device? |
| --- | --- | --- |
| 0 Observe | handshake, `INFO`, attendance, timezone, offline replay | No |
| 1 Safe writes | create scratch user, name, door permission, face, fingerprint, card | Scratch user only |
| 2 Preservation | enroll face, fingerprint, card, password by hand first, then update dates and name, re-check each | Scratch user only |
| 3 Destructive | scoped delete (counts before and after), duplicate fingerprint refusal | Scratch user only |
| 4 Resilience | reboot, power cut, network drop mid-command, busy retry | Scratch user only |

The harness writes a `biometric_certification_runs` row and the per-step results, then proposes registry
rows. **A platform admin approves them**; the harness never opens a gate by itself.

### 4.5 Protocol layer
Split `adms-protocol.ts` behind a `DeviceDialect` interface (detect, parse info, build command, parse reply).
Keep `tna` and `ac` as the first two. Store **golden captures** per model and firmware under
`fixtures/devices/<model_key>/<firmware>/` and replay them in `scripts/test-essl-relay.mjs`, so adding a
model cannot silently change how the Orcus is handled. A device with no push option would need an
on-site agent speaking port 4370. That is out of scope here and is decided at qualification (4.8).

### 4.6 Tiers (what a customer may be sold)
- **A, attendance only:** `heartbeat`, `info_parse`, `attendance_read`, `time_zone_ok`, `offline_replay`.
- **B, enrollment:** A plus `inventory_read`, `user_create`, `name_update`, `face_enroll` or
  `fingerprint_enroll` or `card_enroll` (whichever the model has), `duplicate_fingerprint_refused`.
- **C, door automation:** B plus `door_authorize`, `validity_update` with all `preserves_*` for the
  credential types the model has, `user_delete_scoped`, `survives_reboot`, `survives_power_cut`.

The matrix `DEVICE-COMPATIBILITY.md` is generated from the registry, and the sales rule is: sell only a
tier whose full set is `proven` for that exact firmware. As things stand, **even the Orcus is not yet
Tier C**: card and password preservation are unproven (SMART-ACCESS.md, 27 Oct).

### 4.7 Site check (per install, about 10 minutes, any certified model)
Heartbeat arrives; reported model and firmware equal a certified row; device clock offset within a few
minutes of IST; enroll one test member, scan, and see the attendance row; door opens inside the window
and not outside it; delete the test member. If firmware differs from the certified row, the install
stays Tier A until that firmware is certified.

### 4.8 Qualifying a new model
1. Get a loan or purchased unit. No paper certification.
2. Menu check: does it have a cloud-server (ADMS) setting? If not, stop; it needs the on-site agent.
3. Capture raw traffic with `device-push-probe.mjs` (read-only), save fixtures, work out the dialect.
4. Obtain the vendor's push protocol document for that firmware.
5. Run the harness, review the proposed rows, approve.
6. One pilot gym for about a week, comparing command failure rate and heartbeat gaps against the Orcus
   baseline. Go only if no data-loss capability failed and the rates are comparable.

### 4.9 Operating rules
- Certification is for the exact firmware. On any firmware change the capability function returns false
  and the device is flagged "needs re-certification" in the admin screen.
- A failed capability is stored as `failed`, not deleted, so it is not retried blindly.
- Destructive steps only ever touch the scratch member, and the harness refuses to run on a device with
  real members unless a platform admin names the exact serial.

## 5. Build order

1. Capture step 0 on the Orcus to see its real model fields (read-only, no schema change).
2. Migration `0153` (registry, runs, `app.device_capability`), backfill Orcus, admin RPCs and a read-only
   admin view.
3. Switch call sites from the column pairs to `app.device_capability`, behind the OR with overrides.
4. Harness phases 0 and 1, built from existing probe scripts; run on the Orcus to prove the harness
   reproduces what is already known.
5. Phases 2 to 4, then close the Orcus card and password gap.
6. Dialect split and fixtures. Do this before the first second-model unit arrives, not after.
7. Generated matrix and the site-check script.

## 6. Decisions needed from the owner

- Which models come first, and can loan units be obtained?
- Is a device with no push option in scope (needs the on-site agent), or simply unsupported?
- Does only a platform admin approve certifications? (Proposed: yes.)
- Is the first target Tier B (cheaper to certify) before Tier C?

## 7. Not verified

Nothing was run on hardware or against a database. Model-name fields, the behaviour of non-Orcus
firmware, and the MB160 push capability are all unknown. The migration number is a proposal.
