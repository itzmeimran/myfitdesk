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
device logs and posts this JSON, is **not built**. For devices with a Cloud
Server (ADMS) setting it may not be needed at all: see "Device push test" below.

## Sync endpoints (scaffolding)

`POST /api/integrations/essl/sync` and `/sync/member` check role (owner),
entitlement, activation and configuration, then compute an allow/block **plan**
from membership records (`sync-plan.ts`). The eSSL adapter
(`provider.ts`) has `liveAccessSync: false`, so they return **501** with the
plan and write no job. `GET /sync/status` returns connection state and recent
jobs. Nothing can delete a device user; "block" means deny, never remove.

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

- **Receiver:** `src/app/iclock/[...path]/route.ts`, on `dev` since `5f518b0`,
  with protocol helpers in `features/smart-access/adms-protocol.ts`
  (`npm run test:adms`). It logs one `[essl-adms]` line per request and gives
  the replies the device expects. It stores nothing and sends no commands. It is
  not in the proxy matcher and not wrapped in `withApiMonitoring`. Confirmed
  answering on dev on 2026-10-21. Dev is behind Vercel Authentication, so it
  needs the protection-bypass header, which the relay adds.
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

## Plan for live eSSL

Decided with the owner on 2026-10-21. Each phase ships on its own.

**Phase 1: attendance live, no commands**
1. Device registry: a new migration (take the next free serial after checking
   `supabase/migrations` and `supabase/apply`) adding `biometric_devices`. Columns:
   - serial (unique across all gyms)
   - integration, organization, branch (timezone source)
   - label, firmware
   - status
   - first/last seen
   Only platform-admin functions write it (AdminMyFitdesk). The gym owner sees
   the serial **read-only**; changing it means contacting MyFitDesk support.
   Serials that call in but aren't linked are recorded as "unclaimed", so the
   admin can link them, and their data is never ingested.
2. Receiver: serial → device → integration. Each ATTLOG line goes through
   `ingest_biometric_attendance`:
   - time read in the branch timezone
   - state 255 → `unknown`
   - `device_id` = serial
   - only while `smart_access_active()`
   Biometric lines are dropped by content in both the receiver and the relay.
   `last_successful_sync_at`: advance only to the time of a poll from a device
   with no pending uploads (the device buffers while offline). To be confirmed
   when built.
3. Deploy the relay (steps above). Point the test device at
   `push.myfitdesk.app`.

**Phase 2: enrollment from Member Details**
1. Readable enrollment IDs: a numeric per-gym sequence (e.g. 1001, 1002…),
   assigned by MyFitDesk.
2. A command queue table: device, member, kind, payload, status (queued → sent →
   succeeded/failed/expired), result code, requested by. `getrequest` delivers
   the oldest queued command; `devicecmd` closes it by id.
3. Per-member credential status (face / fingerprint / card: enrolled, when, by
   whom). It never holds a template or photo.
4. Member Details: icon-only buttons (Lucide face-scan, fingerprint, card; no
   emoji) to enroll, re-enroll and delete. Delete sits behind `ConfirmSheet`.
   Status shows honestly: "Go to the device", then Enrolled ✓ or Failed.
   Deletes use the count check above.
5. Polling, made event-based on our side (owner, 2026-10-21). The device must
   keep polling, because it sits behind the gym's router and nothing can call
   in to it. The relay answers routine polls itself:
   - It forwards a poll to the app only when a per-device "has work" flag is set.
     MyFitDesk raises the flag when it queues a command and lowers it when the
     queue is empty.
   - Punches are always forwarded.
   So the app runs only for real events, and a short `Delay` (5–10s) keeps
   Enroll responsive. On the Cloudflare free plan (about 100k requests a day),
   that covers roughly 11 devices polling every 10s; the paid Workers plan
   covers more.

**Phase 3: door control**
1. Set each member's device `EndDatetime` from their membership. This runs on
   sell, renew, cancel and freeze, plus a daily reconcile. Never driven by a gym's
   own billing state.
2. Unresolved: how the per-user expiration mode gets set for members
   MyFitDesk creates. It could be a device-wide default (owner checking the
   menus), an undocumented field to find on a test user, or staff setting it at
   enrollment.
3. Then implement `applyAccess` and flip `liveAccessSync`.

**Later**
- Card enrollment, once a test card is available.
- Using the enrollment photo as the member's profile picture. Technically
  available (`BIOPHOTO`), but it is a biometric capture. It would need
  per-member opt-in consent and deletion with the face, and it changes the
  "never store a face" rule. Not in the first version.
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
