# Smart Access (eSSL biometric integration)

Optional premium module: eSSL enrollment-ID mapping, member attendance, an
activation workflow, and the groundwork for eSSL sync. Built 2026-10-11.

- Gym side (this repo): migration `0113_smart_access.sql`, `src/features/smart-access/`,
  `/dashboard/smart-access`, Add/Edit Member, Member Details, `/api/webhooks/essl`,
  `/api/integrations/essl/sync{,/member,/status}`.
- Platform-admin side (AdminMyFitdesk): migration `1032_smart_access_admin.sql`,
  `/admin/smart-access`. It depends on 0113 and must be applied after it.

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
never a face image or a fingerprint template.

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
device logs and posts this JSON, is **not built**. It's the main piece left.

## Sync endpoints (scaffolding)

`POST /api/integrations/essl/sync` and `/sync/member` check role (owner),
entitlement, activation and configuration, then compute an allow/block **plan**
from membership records (`sync-plan.ts`). The eSSL adapter
(`provider.ts`) has `liveAccessSync: false`, so they return **501** with the
plan and write no job. `GET /sync/status` returns connection state and recent
jobs. Nothing can delete a device user; "block" means deny, never remove.

## Remaining work for live eSSL

1. Find out which eSSL product each gym runs (eTimeTrackLite, eSSL Cloud/ADMS "iclock" push, or the device SDK) and get eSSL's documentation for it.
2. Build the connector (or an ADMS receiver) that posts the contract above.
3. Only after that is verified on a real device: implement `applyAccess` in the eSSL adapter, record each command as a `biometric_sync_job_items` row, and flip `liveAccessSync`.
4. Optionally add gym closures/holidays, so those days aren't eligible.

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
