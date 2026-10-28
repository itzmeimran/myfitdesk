# eSSL / Smart Access: gaps and speed tunings

Audit date: 28 Oct 2026 (IST). Branch `dev`, HEAD `005af23`. Read-only review of the code,
migrations 0113–0148, the Cloudflare relay (`workers/essl-relay`), SMART-ACCESS.md and the
35-item acceptance checklist. Nothing was run against a device or a database for this file.

Each item says whether it is **confirmed in code** or a **hypothesis** that needs a device test.
"Round trip" below means one device check-in → relay → Vercel → Supabase → reply, roughly
1–2 seconds on the dev setup.

---

## 1. Summary

The safety work (0133–0138) is solid: device-scoped identity, counted inventory reads before
writes, tracked face installation, contiguous membership windows, gated removal. The cost is
latency. A new member's first face/fingerprint can need **5–7 sequential round trips** before the
device prompts, and several app-side "warm-ups" that were meant to hide that do nothing because of
a threshold mismatch.

Biggest wins, in order:

1. **Fix the 12-hour vs 5-minute warm-up mismatch** (S1). Cheap, no safety change.
2. **Stop the claim function from parking queued work for up to 60 s** (S2). Cheap.
3. **Let one enrollment session's face → fingerprint → card run on the first inventory read**
   (S3). Needs a migration, keeps the identity guard.
4. **Retry the "reading device" wait every 2 s instead of every 10 s, for all methods at once**
   (S4). Client-only.
5. **Fix the three open access defects**: archive does not block the door, expiry day refuses
   entry, no rejection log (G1–G3).

---

## 2. Where the time goes today (new member, face + fingerprint)

| Step | Round trips | Notes |
|---|---|---|
| Owner opens Enroll page | 0–1 | Warm-up read only if inventory is older than **12 h** (see S1), so usually none. |
| Press Start → `queue_biometric_command` | – | Accepted with a 12 h-old inventory… |
| Claim at dispatch | +1 | …but dispatch needs a read under **5 min**, so `sync_users` is sent first. |
| Client waits for read | +0–10 s | If enqueue was refused with `55000`, the page retries every **10 s**, one method per tick. |
| `upsert_user` (create, with dates) | +1 | Inventory now invalidated (`owned_user_write`). |
| `authorize_user` | +1 | Allowed by the 2-minute chain exception. |
| `enroll_face` → scan | +1 | Device prompts here. |
| Face hand-back → install result | +1 | Template held in relay memory. |
| `enroll_fingerprint` | +1 (+1) | If the face took > 2 min from the create, the chain exception has lapsed and **another full read** is needed first. |
| Fingerprint hand-back → install | +1 | |

Measured so far: idle face prompt "immediate" after the relay wake-up (queue→send 2.7 s);
expired renewal date confirmed in 3.7 s; early renewal 7.3 s because it waited for a read.

---

## 3. Speed tunings (enrollment and renewal)

### S1. Warm-up reads never fire within 12 hours — confirmed in code, high impact, low risk

- `prepare_device_for_enrollment` returns early when `users_synced_at > now() - 12 hours`
  (`supabase/migrations/0127_prepare_device_for_enrollment.sql:38`; not redefined later).
- Dispatch requires `users_synced_at >= now() - 5 minutes`
  (`app.biometric_inventory_ready`, `0135_verified_biometric_inventory.sql:36`).
- Effect: the Enroll page's background read (`use-member-enrollment.ts:134`) and the **staff**
  renewal warm-up (`actions.ts` `prepareMemberDevicesForRenewal`, staff fallback branch) do nothing
  for 12 hours after any read. The read then happens on the critical path at dispatch. The owner
  renewal path calls `queue_biometric_command('sync_users')` directly with a 3-minute check, which
  is why it behaves differently from staff.
- The enqueue check in `queue_biometric_command` also uses 12 hours (`0135:331`, `0144:125`), so
  enqueue and dispatch disagree.
- Fix (new migration): make `prepare_device_for_enrollment` refresh when older than ~3 minutes,
  keeping its existing de-duplication and 30-second failure back-off. Update the stale "12 hours"
  comment in `actions.ts:290`.

### S2. Claim returns "nothing" while work is still queued, so the relay parks it — confirmed in code

- Several branches of `claim_next_biometric_command` (`0139`) cancel or fail the chosen command
  and `return null` (already-confirmed dates, upsert for a present user, PIN collision, a stale
  write). Other commands may still be queued behind it.
- The relay then calls `/settle` with `gotCommand=false`, which clears `hasWork`
  (`workers/essl-relay/src/desk.ts:224`). The next check-in is held until the hold runs out or the
  60-second heartbeat (`desk.ts:30`). The 0128 database signal fires only on **insert**, not on these
  updates.
- Fix: after a cancel/fail inside the claim, continue to the next eligible command (loop) instead
  of returning null. Alternatively return a "more queued" flag that the receiver passes back as a
  header so the relay keeps `hasWork`.

### S3. Let one enrollment session finish on one inventory read — confirmed in code, needs migration

- Every successful `upsert_user` invalidates the inventory (`owned_user_write`). Follow-on writes
  for that same identity are allowed only if the create completed **within 2 minutes**
  (`app.biometric_write_inventory_allowed`, `0135:69`).
- A face scan plus installation easily passes 2 minutes, so the queued fingerprint (and card)
  needs another full user read first. On a terminal with hundreds of users that read grows.
- Fix: for commands created **before** the create was sent (already required:
  `c.created_at <= previous.sent_at`) and bound to the same `device_enrollment_id`, widen the window
  to the enrollment session (e.g. 10 minutes, matching the `enroll_*` sent expiry). The identity
  binding is what makes it safe, not the 2 minutes.
- Further option (bigger, needs care): after MyFitDesk's own acknowledged `upsert_user`, update the
  snapshot (old set + new PIN) instead of invalidating it, so the **next new member** does not need
  a full read either. Keep full invalidation on handshake, reconnect and any device-originated user
  change.

### S4. "Reading device" retry loop is slow and serial — confirmed in code, client-only

- On `55000` the page retries every `AUTO_RETRY_MS = 10_000`, up to 6 times, and only the first
  waiting method per tick (`use-member-enrollment.ts:257`, `enrollment-panel.ts:292`). A read that
  finishes in 3 s still costs ~10 s; face + fingerprint + card costs ~30 s.
- Fix: retry at 2 s with back-off (2, 2, 3, 5, 8…), and resubmit all waiting methods in one pass
  (in order, since the device works through them in order). Better still, subscribe to the read
  finishing (the member's `biometric_device_enrollments` already streams; a small RLS-safe
  "inventory ready" signal would let the page retry the instant it lands).
- Note: 6 × 10 s = 60 s cap. A large device read can exceed that and show "did not finish its ID
  check within a minute". Base the cap on time, not attempt count.

### S5. Warm the device while the Add Member form is open — suggestion

- Add Member no longer touches the device (by design). But it is the moment the owner is typing
  name/phone/plan for 30–90 s. Calling the (fixed, S1) `prepare_device_for_enrollment` once when
  the form opens, if Smart Access is active, means the read is done before "Enroll user" is pressed.
  Read-only, de-duplicated, no identity created.
- Same for Edit member and the member profile when a device link exists.

### S6. Send create + authorize in one check-in — hypothesis, needs a device test

- The receiver hands over exactly one `C:<id>:<cmd>` per poll and holds everything else while any
  command is `sent` (`0139` claim, `status = 'sent'` check at line 143).
- ADMS replies may carry several `C:` lines. `upsert_user` and `authorize_user` for the same new PIN
  are always sent back to back; batching them saves one round trip per new member (~1–2 s).
- Risk: the database tracks one in-flight command per device. Batching needs both commands marked
  sent together and both results accepted in any order. Test on `NYU7252101091` before building.

### S7. A walked-away scan blocks the whole device for up to 10 minutes — confirmed in code

- An `enroll_face` / `enroll_fingerprint` stays `sent` for up to **10 minutes**
  (`0139:128`), and while anything is `sent` the device gets no other command. The UI gives up
  after 2 minutes. During that window renewals, date updates and other members' enrollments wait.
- Fix: expire a sent scan with no capture result at ~2–3 minutes (match the UI and the device's own
  enroll timeout once measured). Let "Skip" on the Enroll page cancel a sent scan by expiring it
  in the database (the terminal's own prompt then times out by itself).

### S8. Smaller UI latency items

- Realtime listens only to `biometric_device_enrollments`; command status moves (queued → sent)
  appear on the 15-second poll (`POLL_MS`). If `biometric_device_commands` changes for this member
  were published (RLS-scoped), "Queued" would flip to "Look at the device" immediately.
- The 20-second "Couldn't confirm the device status" error (`use-member-enrollment.ts:124`) can fire
  on a slow cold start even though the command is fine. Make it a soft "still waiting" note.
- Default selection offers face, fingerprint **and** card. Most gyms will not use cards. Remember the
  gym's last choice (or an owner setting) so the common case is one tap.

---

## 4. Correctness and access gaps

### G1. Archiving a member does not block the door — confirmed (checklist item 6)

Archive queues `delete_user`, which never dispatches while the removal gate is closed, and the date
path skips archived members, so the old dates stay on the terminal. Fix: on archive, queue a
`set_validity` with `end = yesterday` (the date gate is already open on the dev firmware); on
restore, re-queue the real window. Physical removal can stay gated.

### G2. Member is refused on their expiry date — owner-observed defect (item 8), cause is a hypothesis

`app.member_door_window` includes the end date (`end_date >= today`) and sends `EndTime=YYYYMMDD`.
0132's notes say "EndTime = today still opens"; the 28 Oct trial says it does not. Candidates to
test, in order: (a) the terminal treats `EndTime` as 00:00 of that day on this firmware; (b) the
membership's `end_date` changed meaning after the cut-to-cut date change; (c) device clock or
time zone is off. If (a), send `end_date + 1` for this firmware only, recorded as a capability like
the date gate. Re-test 11:59 pm / 12:01 am (item 17) in the same session.

### G3. Rejected door attempts are not stored — confirmed (item 28)

RTLOG refusals are counted, not saved. Owners cannot answer "why couldn't X get in". Add a small,
privacy-scoped rejection log (member, device, time, reason code; no biometrics) with short
retention.

### G4. Devices on other firmware silently get no date updates — confirmed design, production risk

Existing-user date writes and removals are gated per **exact firmware**. Only
`ZAM70-NF24HA-Ver3.3.11` on the dev device is open. A new gym's terminal on any other firmware will
accept new users with dates but will **never** receive renewals, freezes or expiries until someone
runs the acceptance trial. Show this on Smart Access → device ("Date updates not yet verified for
this firmware") and on the member panel, and give MyFitDesk admin a scripted acceptance path.
Same for a firmware upgrade on an existing device (the capability lapses automatically).

### G5. Old PIN keeps its dates after an ID change — likely (item 21)

With removal gated, a member moved to a new device PIN leaves the old PIN on the terminal with its
last dates. Apply G1's approach: push `end = yesterday` to the abandoned PIN.

### G6. Names are written only on creation — confirmed (item 13)

Later name edits never reach the terminal. Low risk (dates, not names, grant access) but confusing
in User Mgt. Queue a sparse `DATA UPDATE user Pin=…\tName=…` once the sparse-update preservation
trial covers names; reword checklist item 13 to drop phone/photo.

### G7. Unmanaged device users keep their permissions — confirmed

At the 26 Oct read, 6 of 7 PINs had no MyFitDesk mapping. Unknown users are not blocked
automatically. Add an "Unlinked users on this device" review with Link / Block (expire dates) actions
on the Smart Access page.

### G8. Duplicate biometrics depend entirely on the terminal — confirmed

The terminal refused a duplicate face and finger on 28 Oct, but an earlier cross-user fingerprint
duplicate was accepted and has no root cause. The app has no matcher. Keep this listed until the
earlier acceptance is explained (enrollment path, finger index, device state).

### G9. Time zone is hard-coded — confirmed

`member_door_window` and the daily reconciliation use `Asia/Kolkata` (`0137:38`, `:101`). Correct
for India per the project rule; wrong for a branch in UAE or Singapore (both offered in Settings).
Use the branch time zone if non-Indian branches are planned, otherwise block Smart Access for them.

### G10. Smaller items

- Card (RFID) enrollment has never been tested with a real card; card/password preservation after
  a date update is untested (no test user has them).
- Enroll is offered only after a membership is sold (`AddMemberForm.tsx:571`). A UPI member waiting
  for owner confirmation has no subscription yet, so cannot be enrolled while standing at the desk.
  Because creation sends a closed window when there is no active term (`end = today - 1`), enrolling
  before payment is safe; access opens when the membership is confirmed. Consider allowing it.
- The Enroll page treats a lapsed term as "has membership" (`pickCurrentTerm` returns lapsed terms).
  Fine for enrollment, but the page should say "Membership expired — the device will refuse entry
  until renewed" so the owner is not surprised.
- No template backup: a replaced or factory-reset terminal means re-enrolling everyone.
- Staff: only linking an existing device ID is supported; check whether remote enrollment for staff
  is wanted.
- Offline device: the page shows offline, but a queued enrollment then waits silently. Show "last
  seen N min ago" next to the Start button and warn before queuing.

---

## 5. Production readiness gaps

- **Relay points at dev only.** `UPSTREAM_ORIGIN = https://dev.myfitdesk.app`
  (`workers/essl-relay/wrangler.toml`), and the app's wake-up URL is hard-coded to
  `https://push.myfitdesk.app/_desk/signal` (`signal-relay-desk.ts:10`). Production needs its own
  relay (or routing by serial) and an env var for the signal URL. Otherwise prod sales would wake a
  relay that forwards to dev.
- **Network allow-list is exact serial + IP.** A gym on a dynamic home/office IP will be locked out
  after its ISP changes the address. Decide the policy (per-gym range, or serial-only with rate
  limits) before onboarding the second gym.
- **Migrations 0121–0148 are not on production.** They must go in order; 0146/0147/0148 include
  dev-device-specific apply scripts that must not be copied to prod as-is.
- **No firmware acceptance runbook for new devices** (see G4).
- Relay hold is tuned on one terminal. Watch Cloudflare invocations per device (8.87k on 26 Oct for
  one device) as more gyms join.

---

## 6. Suggested new-member workflow (smooth path)

1. Owner opens **Add member** → background device read starts (S5, with S1 fixed).
2. Owner saves member + plan + payment. Primary button on success: **Enroll now** (opens Enroll
   page with the gym's usual methods pre-selected and starts immediately; one tap to change).
3. Device shows the face prompt in ~2–4 s (read already done; create + authorize batched if S6
   proves out).
4. Face → fingerprint → card run back to back on the same read (S3); each step shows "Look at the
   device" the moment it is sent (S8).
5. Done screen: "Device access set up. Valid until 27 Nov." with the dates the device actually
   confirmed.
6. If the owner walks away, nothing blocks the device for more than ~2–3 minutes (S7).

Target: under 10 seconds from "Enroll now" to the first prompt on a cold device, under 3 seconds on
a warm one, versus up to 20–30 seconds in the worst case today.

---

## 7. Suggested order of work

| # | Item | Type | Migration | Risk |
|---|---|---|---|---|
| 1 | S1 warm-up threshold | Speed | Yes (prepare RPC) | Low |
| 2 | S2 claim keeps going after a cancel | Speed | Yes (claim) | Low |
| 3 | G1 archive pushes expired dates | Access | Yes | Low |
| 4 | S4 faster, parallel retry | Speed | No | Low |
| 5 | S7 shorter sent-scan expiry | Speed | Yes | Low |
| 6 | G2 expiry-day test then fix | Access | Maybe | Needs device test |
| 7 | S3 session-wide chain window | Speed | Yes | Medium (identity rule) |
| 8 | S5 warm-up on Add Member / profile | Speed | No | Low |
| 9 | G4 firmware gate visibility | Prod | No | Low |
| 10 | Prod relay + signal URL env var | Prod | No | Medium |
| 11 | G3 rejection log | Feature | Yes | Low |
| 12 | S6 batched commands | Speed | Yes | Needs device test |
| 13 | S3 delta inventory after own writes | Speed | Yes | Medium–high |

Allocate migration numbers from the next unused serial after checking both
`supabase/migrations` and `supabase/apply` (0148 is the latest seen here).
