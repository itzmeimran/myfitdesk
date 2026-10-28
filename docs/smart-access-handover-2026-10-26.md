# Smart Access / eSSL handover — 26 October 2026

## Objective and user instructions

Continue the Smart Access audit/fixes in FitDeskApp. Work only on `dev` and dev Supabase `pgedlnxuuelmtpmbkdwm` (`https://dev.myfitdesk.app`). NEVER push main or touch production `clbphruocsqsmklmrloq` without a new explicit instruction. Repository: `https://github.com/itzmeimran/myfitdesk.git`.

The user wants priority fixes completed sequentially, updating SMART-ACCESS.md with **implementation completed / acceptance testing pending**, then immediately taking the next item. Develop functionality first; keep checks focused. Full landing/hardware acceptance is the next milestone, not something already proved by mocks. User requested this handover before final delivery of priority 6.

Read AGENTS.md and the Supabase skill. Use sequential SQL filenames; inspect BOTH migrations and apply scripts before allocating the next number. **0133–0138 have all been executed on dev and are frozen. Do not edit/reapply historical schema files to change behavior. Next schema correction needs a new unused serial (inspect before choosing 0139).** Read the relevant bundled Next guide before writing Next code. Reuse shared Select/DatePicker/TimePicker. Do not spawn subagents unless explicitly authorized by the user or applicable instructions.

Workspace: `C:/Users/user/Documents/my vault/FitDeskApp`, PowerShell, IST. Never print env files, Vault values or tokens.

## Exact Git / delivery state

Branch is `dev`, origin is `itzmeimran/myfitdesk`.

Committed and pushed to origin/dev:

- `607fb7c` — device-scoped identities/attendance (priority 2).
- `e274c77` — verified inventory before writes (priority 3 / 0135).
- `1b015dc` — tracked face installation (priority 4 / 0136).
- **`55b63fa` — validity reconciliation (priority 5 / 0137), current HEAD.**

Earlier priority 1 security commits were already delivered. **Priority 6 / 0138 is applied to dev DB but its code/files are UNCOMMITTED and NOT PUSHED.** Do not lose these working-tree changes. Finish review/docs, commit and push dev, verifying branch/remote first. User asked to switch sessions, so no priority-6 delivery commit was made.

Expected pending task files:

- Modified AGENTS.md, SMART-ACCESS.md, src/core/db/database.types.ts, src/features/smart-access/queries.ts.
- Modified read-only supabase/apply/0133_verify.sql and 0135_verify.sql to follow newer function wrappers. These are verification corrections, not edits to applied migrations.
- New supabase/migrations/0138_guarded_biometric_removal.sql; identical supabase/apply/0138_combined.sql; 0138_verify.sql.
- New supabase/apply/smart_access_current_verify.sql (combined SELECT-only schema checks).
- New scripts/check-biometric-removal-invariants.mjs (10 isolated PGlite safety checks).

Unrelated/pre-existing changes — leave alone:

- Modified supabase/.temp/cli-latest (CLI side effect).
- Untracked supabase/apply/0130_queue_test_delete.sql and block_test_tz.sql.
- Untracked tmp/ containing prior device probes/logs. Do not commit raw logs or expose their personal/credential data.

## Dev migration status

| Migration | Dev execution | Structural checks |
| --- | --- | --- |
| 0133 secure relay | Applied | 7/7 |
| 0134 scoped identity | Applied | 12/12 |
| 0135 verified inventory | Applied this session | 12/12 originally; current wrapper-aware verifier updated |
| 0136 installation result | Applied this session | 11/11 |
| 0137 membership validity | Applied this session | 14/14 |
| 0138 guarded removal | **Applied this session** | **14/14 on live dev** |

No prod SQL was executed. CLI queries deliberately do not modify remote migration-history bookkeeping. Do not reconcile history unless asked.

Combined current checks in supabase/apply/smart_access_current_verify.sql completed successfully on dev: **70/70 PASS** across 0133-0138 (7 + 12 + 12 + 11 + 14 + 14). The two older 0135 verification assertions were updated to follow newer function wrappers; no applied schema file was changed. The initial aggregate temp-table approach was rejected in a read-only transaction, then replaced with the current pure SELECT CTE version, which passed. No tool sessions remain pending for this verification.

## Deployments / device

- Canonical dev app was inspected as **Ready after priority 4 / 1b015dc**. Priority 5 / 55b63fa was pushed later; inspect its deployment readiness and commit before declaring all landing checks complete.
- Cloudflare Worker `myfitdesk-essl-relay` is deployed at `push.myfitdesk.app`, upstream `https://dev.myfitdesk.app`.
- Latest relay version: **f94c2f0c-43eb-4ebe-a28e-294a39e0b959** (priority 4 tracking/results/revalidation). No worker change is required by 0137/0138.
- Test device serial **NYU7252101091**, AC Push (`acc`), firmware historically `ZAM70-NF24HA-Ver3.3.11`.
- User configured **Domain Name ON, server push.myfitdesk.app**, no port, restarted it. Contact with dev was confirmed earlier. Do not infer that it is online now without checking.
- Trusted device public IPv6: **2405:201:c038:e064:ba41:d9ff:fe11:b6d9**. PC public IPv4 **49.43.200.43** is deliberately NOT allowed. PC LAN 192.168.29.53 is not the cloud server.
- Worker DEVICE_NETWORK_ALLOWLIST secret is exact serial/IP, not wildcard or automatic learning. ESSL_RELAY_SECRET is separately configured on Worker and Vercel preview/dev. Never print either secret.
- Firmware has no confirmed secret header transport or server certificate validation; network admission is containment, not cryptographic firmware authentication.

## Implemented priorities

### 1. Security (0133)

HMAC binds method, path/query, body digest, timestamp, nonce and handback PIN; nonce replay and rate limits; signed app gateway before service client; bounded bodies; exact serial/IP allow-list and Cloudflare rate limiter before addressing Durable Objects. One-use handback authorization, subsequently replaced by tracked installation APIs in 0136. Basic signed/unsigned/replay checks already passed. Full hardware acceptance pending.

### 2. Device-specific identity (0134)

biometric_device_enrollments is authoritative `(device, PIN, person)` ownership and per-device credential state. Global gym ID is only a preferred reference. Conservative legacy backfill; ambiguous mappings require explicit device-specific linking. Command identity snapshots; attendance resolves serial -> device -> local PIN and saves branch/device. Archive has no branch-wide fallback. Member/staff linking UI chooses actual device. Unlink does not erase physical biometrics. Ownership rows cannot be transferred to a different person. Historical attendance untouched.

### 3. Complete inventory (0135)

Private staging tied to the exact sent sync command. Promote only a complete unique-count snapshot. AC uses returned row count; T&A requires fresh INFO UserCount, never MaxUserCount capacity. Persistence errors return 503 rather than silently acknowledging. Fresh 5-minute readiness at enqueue AND dispatch, including existing users; reconnect/observed changes invalidate. Occupied free reservations cannot be overwritten. Only the exact short create -> authorize -> capture chain may proceed without another read (empty users may not persist). Serialized per-device claims prevent concurrent sends. Device registration changes reset readiness.

### 4. Capture vs installation (0136)

AC face Return=0 remains pending until a unique DB-allocated handback installation ID reports success. Relay forwards these results instead of swallowing them. It revalidates the exact attempt before releasing a memory-held template, blocking archive/unlink/cancelled attempts. Missing result/lost handback becomes retryable failure. Failed replacement retains last verified installation date; UI does not promise physical preservation without checking. Historical AC capture-only dates moved to face_preverification_reported_at and status unverified; physical device untouched. No template backup was added. Replacement hardware normally needs fresh enrollment/vendor transfer.

### 5. Membership validity (0137)

Contiguous intervals only, inclusive dates, IST, no grace. Separate future booking cannot bridge an inactive gap. Frozen/cancelled/deleted terms grant nothing; current or next active interval is selected. Offline device remains restricted until next interval can be sent. All confirmed local sources, including manual links, covered. Desired/confirmed revisions distinguish stale ACKs. Subscription/link triggers, bounded poll-time reconciliation (100 stale identities per poll), refresh of chosen write before dispatch, scoped repair RPC and member-panel pending status/Sync door access.

Existing-user validity command contains ONLY Pin, StartTime, EndTime — no card/password/name/group/privilege replacement. Full creation cannot overwrite an already present user.

**IMPORTANT GATE:** existing-user date dispatch is OFF until exact-firmware sparse-update preservation acceptance. No capability was enabled. After proving on an isolated user with nonempty card/password that omitted fields survive, trusted service/admin context can record biometric_devices.validity_update_firmware=firmware and validity_update_verified_at=now(). If sparse updates clear omitted fields, leave gate CLOSED and implement a supported preservation approach. Return=0 alone is not proof.

### 6. Guarded removal / lifecycle (0138, local code pending delivery)

- Exact-firmware scoped_removal_firmware/scoped_removal_verified_at required for physical delete_user/delete_authorization. Not enabled by migration.
- Before delete: fresh counted inventory, exact fixed command text, exact local identity/PIN. Snapshot all before IDs and expected IDs (only target removed), privately.
- Invalidate inventory immediately when sending delete. No following mutation until complete post-read resolves removal, including lost ACK paths.
- Exact expected set => verified. Negative/lost ACK with unchanged set => not_removed / bounded retry. Unexpected extra loss/addition => per-device writes_quarantined_at/reason; other devices/gyms unaffected. Held face installations also respect quarantine.
- Snapshot proves user IDs, **not preservation of other users' face/fingerprint templates**. That remains a mandatory hardware acceptance check and prerequisite to enabling removal capability.
- Archived cleanup reconciles confirmed identities with bounded retries, no branch fallback.
- Restored member may enroll again after verified absence (removed/missing reason, same branch, fresh inventory, no outstanding removal), converting their retained reservation to allocated. No silent recovery of explicit unlink/move/replacement identities.
- Member branch move disables old-device attribution, cancels old work, queues only scoped permission revocation (not physical biometric deletion).
- Device branch/serial/status change cancels work, invalidates inventory/capabilities and disables old mappings. Cross-gym reassignment with retained identities rejected; unlink/re-register instead.
- Physical device contents/permissions are NOT magically erased by changing app assignments; review them before activating a moved/replacement device. Staff offboarding and unmanaged physical IDs are not proven by these member workflows.

## Focused validation already passed

- 0134: 7 identity invariants.
- 0135: 8 inventory invariants; receiver 76 checks.
- 0136: 6 installation invariants; security 9; relay 43; panel 14.
- 0137: 9 validity invariants.
- 0138: 10 removal invariants, including identical PINs on different devices, lost ACK, mismatch quarantine, restored enrollment, branch move and cross-gym rejection.
- TypeScript and targeted ESLint passed for each implementation, including current 0138 type/query changes.
- Worker dry-run and deployment passed for 0136.
- No live create/enroll/delete hardware acceptance was initiated this session.
- Security advisors after 0136: 237 warnings, primarily existing authenticated SECURITY DEFINER RPC exposure warnings. No new private inventory/handback helper issue found. No broad cleanup attempted. Recheck relevant new 0137/0138 objects before final delivery if useful.

## Immediate next steps

1. Read current working tree and this handover. Combined current dev verification is already 70/70 PASS. Review the pending delivery; 0138 is ALREADY APPLIED and frozen.
2. Finish priority-6 SMART-ACCESS.md narrative/status and acceptance instructions. Keep hardware tests pending. Check SQL combined copy matches migration.
3. Review pending 0138 code (tests are focused, not a comprehensive audit), commit only task files, verify branch/origin, push dev. Leave unrelated tmp/probe/temp files alone.
4. Verify latest dev Vercel deployment commit/Ready and expected Worker version; run current combined read-only schema checks. Do not claim complete landing before checking.
5. Start the agreed acceptance milestone after delivery. Check queue state first; never claim/send a command merely to simulate a heartbeat. Use isolated test members and require human presence for capture.
6. Mandatory hardware tests: full inventory count correlation; face capture/install and failed replacement; sparse dates preserve nonempty card/password; exact scoped user + authorization deletion preserves another person's face/fingerprint/card and other devices/gyms. Only then enable relevant firmware gates. Include offline/reconnect and lost-result recovery.
7. Then verify remote registration, expiry/unknown-person denial, renewal/date extension, freeze/unfreeze, archive/restore and preservation scenarios from SMART-ACCESS.md.

**Outstanding functional limits to keep explicit:** AC remote fingerprint enrollment is still rejected by current command builder, despite earlier probe evidence mentioned in project notes. It needs product implementation/validation before promising the requested complete remote fingerprint workflow. Existing unmanaged device users may still have local permissions; review/link them rather than asserting that all unknown MyFitDesk IDs are blocked automatically. No biometrics backup/restore exists.

## Safe command references

Commands from repo root; pass intended project explicitly:

```powershell
$env:NODE_EXTRA_CA_CERTS=Join-Path $env:TEMP 'myfitdesk-audit-system-roots.pem'
$env:SSL_CERT_FILE=$env:NODE_EXTRA_CA_CERTS
npx supabase db query --linked --project-ref pgedlnxuuelmtpmbkdwm --file supabase/apply/smart_access_current_verify.sql
```

The cert file contains public system trust roots, created to handle local TLS interception; do not disable TLS verification. For Vercel/Wrangler use NODE_EXTRA_CA_CERTS similarly. `npx vercel inspect https://dev.myfitdesk.app` checks canonical dev. Worker commands run in workers/essl-relay; no further Worker change currently pending.

Focused scripts:

```powershell
node scripts/check-biometric-removal-invariants.mjs
node scripts/check-biometric-validity-invariants.mjs
node scripts/check-biometric-installation-invariants.mjs
node scripts/check-biometric-inventory-invariants.mjs
npm run typecheck
```

Do not repeatedly run comprehensive suites during development. Some historical tests/assertions expect old unsafe behavior; update focused tests to current intended behavior without weakening safety.
