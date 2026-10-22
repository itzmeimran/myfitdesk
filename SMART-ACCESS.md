# Smart Access (eSSL biometric integration)

Optional premium module: eSSL enrollment-ID mapping, member attendance, an
activation workflow, and the groundwork for eSSL sync. Built 2026-10-11.

- Gym side (this repo): migration `0113_smart_access.sql`, `src/features/smart-access/`,
  `/dashboard/smart-access`, Add/Edit Member, Member Details, `/api/webhooks/essl`,
  `/api/integrations/essl/sync{,/member,/status}`.
- Platform-admin side (AdminMyFitdesk): migration `1032_smart_access_admin.sql`,
  `/admin/smart-access`. It depends on 0113 and must be applied after it.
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

## Live eSSL integration: start here (handoff, 2026-10-21)

A new session picking this up should read this section, then "Device commands"
above for the exact command strings and the traps.

**Where things are (updated 2026-10-22)**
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
   member already have Take photo), not pulled from the device. Decided 2026-10-22,
   so no photo ever has to leave the device and no extra consent flow is needed.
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
     user with counts. It was not tested on 2026-10-21.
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
