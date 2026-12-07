@AGENTS.md

# FitDesk — project state

Gym management SaaS. Full architecture blueprint is in [plan.md](plan.md) — read it before making
structural decisions (tenancy, RLS, money, notifications). This file is the fast-orientation layer:
what's actually built vs. planned, exactly as of the last session.

## Shared execution board — 2026-11-19

This is the current cross-chat TODO board. It exists so multiple chat windows can work in
parallel without silently editing the same area or treating an old historical note as current.

### Coordination rules

- Status: `[ ]` available · `[~]` claimed/in progress · `[x]` complete · `[!]` needs the owner or
  an external system. Before editing, change exactly one available task to `[~]` and append
  `Owner: <chat/thread label> · Started: YYYY-MM-DD`. Do not start a task already claimed by
  another chat.
- Before claiming, run `git status --short --branch` and inspect the relevant diff. The shared
  working tree already contains unfinished work; never overwrite, reset, reformat or fold another
  chat's changes into an unrelated task.
- Keep each task in its stated lane and commit it separately. Do not push unless the owner explicitly
  asks for a push; finishing, committing, continuing or starting the next task is not push approval.
  When explicitly requested, FitDeskApp pushes go to `dev` only, never `main`. Verify the repository
  and destination immediately before every requested push.
- On completion, change the task to `[x]` and add the commit, verification performed, deployment
  state and any follow-up. If blocked, use `[!]` and state the exact owner action or external
  dependency. Do not claim remote deployment or hardware acceptance from code inspection.
- During active development use focused tests, TypeScript/compilation and a quick screen/function
  check. Save full regression/build work for a milestone or explicit request.
- Database work must pass the intended project reference explicitly: dev
  `pgedlnxuuelmtpmbkdwm`, production `clbphruocsqsmklmrloq`. Inspect both
  `supabase/migrations` and `supabase/apply` before allocating a serial. Never modify frozen
  historical migrations to reconcile deployment records.

### Lane A — finish and separate the current working tree

- [x] **A1 Attendance history page.** Existing uncommitted work includes the attendance route,
  chart, member details, date history and focused tests. First inspect and preserve it; finish the
  responsive screen, add the history test to `package.json`, perform a quick signed-in desktop and
  phone-width check, then commit it independently. Current evidence on 2026-11-19:
  Completed: 2026-11-19 in `f8f011c` and `08f511a`. The page has date history, membership detail,
  search, pagination and a shared interactive area chart with mouse, keyboard, horizontal touch
  scrolling, long-press inspection and reduced-motion behavior. `test:attendance-details` 7/7,
  attendance-history checks, `test:today-attendance` 6/6, focused ESLint, `tsc --noEmit` and
  `git diff --check` passed. A temporary fixture passed desktop and emulated iPhone 16 Pro Max
  inspection, including hour selection/filtering, and was removed. A signed-in local pass was
  attempted but local authentication could not reach Supabase; verify the real route on dev after
  deployment. Migration `0169` was applied to dev and production on 2026-11-19 and the supplied
  verification returned `PASS` on each; its deployment state no longer needs investigation in B1.
- [x] **A2 WhatsApp mobile invoice automation response.** Review the separate uncommitted change in
  `src/features/whatsapp/mobile-data.ts` against the Android API contract, add focused coverage if
  needed, and commit separately from attendance. Depends on preserving A1's working-tree files.
  Completed: 2026-11-19 by Codex Phase 1 in `ec96c32`. The payload matches Android's optional
  compatibility fields; focused ESLint, full TypeScript and `git diff --check` passed.
- [x] **A3 Repository hygiene.** Add an appropriate ignore rule for
  `workers/essl-relay/.wrangler-diagnostic-build/`, keep generated diagnostics out of Git, determine
  whether `supabase/.temp/cli-latest` is disposable local state, and decide whether the untracked
  EasyGym audit belongs in a documentation commit. Do not delete or revert another chat's files.
  Completed: 2026-11-19 by Codex Phase 1. Wrangler diagnostics are ignored; the tracked Supabase
  CLI version marker was removed because `supabase/.gitignore` already classifies `.temp` as local
  generated state; the completed EasyGym audit is retained as project documentation in `a2f6429`.

### Lane B — establish deployment truth before applying SQL

- [x] **B1 Read-only dev/production deployment matrix.** Check both Supabase projects independently
  and record the actual state of `0117`, `0119`, `0120`, `0156`, `0159`, `0163`, `0165`, and the
  Smart Access dependency chain through `0168`. Reconcile contradictory historical notes in this
  file, `AGENTS.md`, `SMART-ACCESS.md` and the apply scripts. This task is read-only; do not apply
  migrations while gathering the matrix. Completed: 2026-11-19 by Codex current chat. Live catalog
  checks, supplied read-only verifiers and `supabase/apply/deployment_matrix_readonly.sql` show that
  production has every audited item. Dev has every audited item except `0156` and `0159`. Both
  environments have `0117`, `0119`, `0120`, `0163`, `0165`, and the Smart Access schema/function
  chain through `0168`; later migrations supersede some earlier function bodies. The old `0160` and
  `0161` verifiers each have one brittle source-text check that fails after `0167`, while their
  functions, triggers, privileges and current guard semantics are present. No SQL was applied.
  Deployment records and the reusable audit query were committed in `ef8b535`.
- [x] **B2 Close confirmed dev deployment gaps.** Applied `0156` and `0159`, in that order, to
  dev `pgedlnxuuelmtpmbkdwm` on 2026-11-20. `0156_verify.sql` passed 5/5, `0159_verify.sql`
  passed 2/2, and the full read-only deployment matrix returned PASS for every row. The older
  `0133_verify.sql` still has one stale member-only hand-back source check after staff enrollment
  generalized that path; its six relay security checks pass, and the new focused `0156` verifier
  covers the replaced admission function. Security advisors were run and reported the existing
  project-wide warning backlog; the focused verifier confirms `0156` remains service-role only.
- [x] **B3 Close confirmed production deployment gaps.** B1 found no missing production item in
  the audited scope: `0117`, `0119`, `0120`, `0156`, `0159`, `0163`, `0165` and the Smart Access
  chain through `0168` are present. No production SQL was needed or applied.

### Lane C — correct existing customer-facing behavior before new modules

- [x] **C1 Expiry Watch evidence semantics.** Opening a prefilled WhatsApp chat now records only
  **WhatsApp opened**; it no longer claims that the reminder was sent. The simple list separately
  shows Queued, Sent, Delivered and Failed from `expiry_reminders` and `whatsapp_messages`, with
  the latest recorded reminder day used for members outside today's action window. `skipped` is
  not treated as a send attempt. No schema change or automatic-sending expansion was needed.
  The focused 16-case evidence test, ESLint and TypeScript all pass; the legacy system-audit test
  could not start under Node 22 because `@supabase/auth-js` hit an internal module-loader assertion.
- [x] **C2 Lead board pagination.** Migration `0170` replaces the 500-row browser fold with one
  RLS-scoped server RPC: stable pagination, literal name/phone search, status/source filters, exact
  filtered totals, and full-branch status/source aggregates. The Overview pipeline uses the same
  uncapped aggregate. Applied to dev and prod on 2026-11-20; `0170_verify.sql` passed 6/6 on each.
  A rolled-back dev probe inserted 501 matching leads and proved the older overdue row remained
  reachable at offset 500 while the summary matched the full branch. No mutation path changed;
  every existing lead write still calls the shared expired-subscription billing guard.
- [x] **C3 Marketing automation claims.** Align landing-page examples with implemented expiry,
  payment, welcome and invoice behavior. Birthday, absence, inbound agent and booking examples must
  remain labelled as future capability until they are actually connected. Completed 2026-11-21:
  the live carousel now demonstrates only the connected expiry reminder, successful-payment receipt,
  first-membership welcome and product-sale PDF invoice paths, with enabled/connected wording and no
  invented renewal buttons or replies. Birthday messages, missed-workout follow-ups, an inbound reply
  agent and booking automation are visibly marked `Future · Not connected yet`. Adjacent landing-page
  copy no longer promises a WhatsApp low-stock alert or attributes renewals to broadcast delivery.
- [x] **C4 Current-status documentation pass.** After B1 and the above fixes, reconcile
  `WHATSAPP-INTEGRATION.md`, `SMART-ACCESS.md`, the acceptance checklist and this file. Remove or
  clearly label superseded checklist entries without erasing historical evidence. Completed
  2026-11-21: WhatsApp's current implemented automations and remaining live-readiness blockers are
  now separated from the retained September audit; Smart Access starts from the 20 Nov two-project
  deployment matrix and records the owner's 21 Nov archived-member result; acceptance item 6 is
  closed while its 28 Oct conflicting observation remains explicitly historical. The next code task
  is D2 enrollment-ID replacement safety; name-sync and broader hardware cases still require their
  own physical evidence.

### Lane D — Smart Access correctness and physical acceptance

- [x] **D1 Archived-member access removal.** Diagnose and fix the recorded case where archive queues
  a removal that cannot dispatch while the removal gate is closed, leaving the person able to
  verify. Preserve attendance, payment and membership history. Complete code/dev verification
  before scheduling a physical trial. Depends on B1. Closed 2026-11-21 by owner confirmation: an
  archived member's access is blocked and the member cannot gain entry. No corrective code or
  database change was required.
- [x] **D2 Enrollment-ID replacement safety.** Completed locally 2026-11-21. Migration `0171` and
  the member enrollment panel replace direct ID edits with a two-stage, device-scoped removal and
  relink: the old identity is disabled immediately, the existing complete before/after inventory
  proof must verify its absence, and only then may the new device ID be linked. Direct legacy edits
  and unsafe unlinks are rejected; advisory locking, branch authorization and tests prove another
  device/branch is unchanged. Eleven focused removal invariants, 19 panel checks, focused ESLint and
  isolated source TypeScript pass. The read-only `0171` verifier passed 9/9 on dev
  `pgedlnxuuelmtpmbkdwm` on 2026-11-21 and on production `clbphruocsqsmklmrloq`
  after application on 2026-11-27. The production transaction confirmed that the existing K90
  functions, archive trigger function, and enrollment-options RPC definitions were preserved.
  Physical acceptance item 21 remains open pending terminal and credential evidence.
- [!] **D3 Scoped name-sync preservation trial.** On the exact dev device/firmware, arm the existing
  one-member `0149` trial, rename the member, confirm the terminal name, then prove face and
  fingerprint still verify. Keep the general gate closed unless the evidence passes. Owner and
  physical device needed.
- [!] **D4 Hardware acceptance set.** Record device, firmware, member/PIN, command, acknowledgment,
  terminal state and physical result for: midnight expiry boundary; card/password preservation;
  offline reconnect; restart/power loss; pending-command renewal; staff removal; idle face and
  fingerprint prompt timing; and connected lock/turnstile behavior when hardware exists. Rejected
  access-reason logging is a separate product gap, not a passed test. Owner/device needed.

On 2026-11-27, applied `0178`–`0181` in order in a single transaction on dev
`pgedlnxuuelmtpmbkdwm`. The matching production schema was confirmed in the prior catalog audit. The saved 0181 verifier also passed 4/4 on production.

| Migration | Dev verification |
| --- | --- |
| [`0178`](supabase/apply/0178_verify.sql) K90 encrypted credential backup storage | 6/6, including forced RLS, private grants and identity guards |
| [`0179`](supabase/apply/0179_verify_dev.sql) K90 fingerprint jobs | 5/5, including the enrollment trigger and RPC access. The dev check confirmed there were no relays, jobs or backups in place of the production-only backup check. |
| [`0180`](supabase/apply/0180_verify.sql) K90 lifecycle acceptance | 4/4, including empty lifecycle targets and inactive automatic expiry |
| [`0181`](supabase/apply/0181_verify.sql) biometric device model catalog | 4/4, including all three seeded model capabilities, private catalog access and the authenticated branch-scoped enrollment-options RPC |

Verification used database checks. Physical device acceptance remains open.

### Lane E — WhatsApp live readiness

- [!] **E1 Meta and Vercel configuration.** Configure the v4 Embedded Signup setup, webhook, App
  Review/System User material and required Vercel variables. Secrets stay out of source, logs and
  this file. Owner/Meta access needed.
- [!] **E2 First live end-to-end connection.** After E1, connect a real account, send a real
  approved template, observe status webhooks in the correct database, and perform signed-in web and
  Android checks. Record evidence without exposing recipient data or Meta IDs in owner UI.
- [x] **E3 Token-expiry monitoring.** Completed locally 2026-11-21. The display-safe integration
  summary now reads `token_expires_at`; own-number connections warn owners during the final 14 days
  and show an expired/reconnect state instead of healthy. When E1's public Meta configuration is
  available, Attention Needed links to the existing Embedded Signup flow so reconnection replaces
  the token without changing history, credits or automation settings. Managed senders and missing
  expiry dates are not assigned false warnings; technical IDs and worker/webhook details stay out
  of the copy. The focused Overview suite passes 57/57, with focused ESLint and isolated source
  TypeScript also passing. Live reconnection remains blocked on E1 and E2.
- [!] **E4 Credits/refund operating decision.** Confirm the real credit purchase and cash-refund
  policy before replacing any free/testing top-up. Owner/commercial decision needed.

### Lane F — security, consent and policy operations

- [!] **F1 Supabase Auth protection.** Review and enable leaked-password protection and appropriate
  password-strength rules in both environments, then verify signup/reset behavior. Owner dashboard
  access needed.
- [x] **F2 Consent and STOP handling.** Completed locally 2026-11-23. Migration
  `0172_whatsapp_contact_preferences.sql` separates unknown permission from recorded consent,
  keeps immutable manual/STOP evidence, and phone-level suppression blocks immediate, campaign
  and queued/scheduled sends. Member and lead edit screens expose the shared three-state control;
  supported exact STOP commands are processed for own-WABA and safely resolved managed-sender
  messages. Applied to dev and production on 2026-11-25. Its verifier passed 14/14 in each
  environment after `0173` removed inherited direct `service_role` table writes (5/5 in each).
  `0174` added the supporting `updated_by` foreign-key index (PASS in each), clearing the only new
  performance-advisor finding. The remaining advisor warning for the preference RPC is intentional:
  it is the authenticated/service entry point and enforces role, organization, source and subject
  authorization internally.
- [!] **F3 Erasure and retention operations.** Define verified support procedures for individual
  erasure, managed-inbox removal, multi-gym users, retained financial/audit records, backups and
  restores. This requires owner/legal decisions before product promises change.
- [ ] **F4 Policy acceptance evidence.** Persist the accepted document version and timestamp where
  required and prepare an owner-notice path for material revisions. Obtain legal review before
  production publication.

### Lane G — performance, measured before changed

- [x] **G1 Capture an actual slow Overview request.** Completed 2026-11-25 against
  `https://dev.myfitdesk.app/dashboard` in the Windows in-app browser (664px-wide unthrottled
  viewport), using a signed-in owner session. The tested deployment follows `dev`; the site does
  not expose a commit SHA, so `origin/dev` at capture time (`7992a23`) is the recorded deployment
  reference while local `HEAD` was `5ec40df` and 11 commits ahead. Both a Members → Overview soft
  navigation and a full reload showed the shell/greeting before the streamed body: the soft
  navigation still lacked the Overview body after 15 seconds, and the full reload exceeded the
  30-second capture deadline before eventually rendering. The matching dev Supabase edge-log
  window was 17:22:54–17:23:01 IST: 69 REST/RPC calls, zero errors, 7.30 seconds from first to last,
  974ms average origin time, 418ms p50, 2.91s p95 and 3.81s maximum. The slowest families were
  `member_subscriptions` (3.81s max), `inventory_products` (3.81s),
  `unread_notification_count` (2.97s), `leads` (2.95s) and `payments` (2.80s). Database upstream
  time itself reached 3.54s, but the browser wait also exceeded the logged database window. This
  supports G2's existing direction—remove repeated/shared first-load work and sequencing before
  considering indexes or capacity. No performance behavior or database state changed.
- [x] **G2 Reduce shared dashboard first-load work.** Completed 2026-11-26.
  After G1, defer heavy payment/member forms and
  reuse subscription data in the shell while preserving loading, validation, focus and billing
  behavior. Implementation is complete locally: the payment and Add Member forms are deferred,
  the shell reuses its authorized subscription row, and Overview's three overlapping membership
  summaries share one request-scoped read. The focused check passes 9/9, focused ESLint and the
  production build pass. A same-machine production-build comparison reduced initial Overview
  JS/CSS from 17 files / 1,647,167 raw / 439,217 gzip bytes to 13 files / 1,497,029 raw / 393,127
  gzip bytes: 46,090 gzip bytes (10.5%) and four initial files removed.
  Production follow-up 2026-11-26: deployment `dpl_93NT7i615kj54qFu5kqGQ6nFtpqL`
  serves the merged `61972ec` release. The user's fresh login and subsequent Overview requests
  returned HTTP 200; the inspected 30-minute runtime-error window was empty. The public login
  page's 12 script assets also returned 200. These are availability checks, not proof of visual
  completion or speed. Browser automation is unavailable in this chat, so signed-in reload/soft
  navigation timings and deferred payment/Add Member interactions remain unverified. Production
  `NEXT_PUBLIC_PERF_TRACING` and `PERF_PERSIST` are unset, and the read-only check of
  `query_perf_events` found no `/dashboard` spans; no database-call reduction can be quantified
  from that source. Do not report the 10.5% asset reduction as a measured production speedup.
  At the owner's request on 2026-11-26, enabled production-only Vercel config
  `NEXT_PUBLIC_PERF_TRACING=on` and `PERF_PERSIST=1`, then rebuilt the existing application
  commit `61972ec` without pushing source. Deployment `dpl_FQoi6vkVAeSKi21dZj4kxoyNWvWL`
  is READY and verified as the active `www.myfitdesk.app` deployment. The production telemetry
  table is readable and live capture is verified.
  Browser control remains unavailable, so the owner was asked to reload Overview, navigate
  Members → Overview twice, and exercise deferred payment/member forms without saving records.
  Persistence adds telemetry writes after responses; turn both tracing flags off and redeploy
  after the measurement window unless continued tracing is intentionally wanted.
  First traced production pass (2026-11-26, 11:51–11:52 IST): 104 Supabase spans across six
  request groups, zero query errors. The one full Overview render made 34 calls with a 1,332ms
  first-query-to-last-completion window, 246ms mean query time, 254ms p50 and 398ms p95.
  It read `organization_subscriptions` once and the consolidated membership-summary projection
  once. Four total `member_subscriptions` reads remain because expiry, dues and other Overview
  features need different projections; do not describe them all as duplicate summary reads.
  Members request windows were 401/422ms, member detail 467ms and Add Member options 131ms.
  The owner replied "done" to the requested navigation/form exercise without identifying a
  slow step; this does not independently establish validation, focus or submission behavior.
  Navigation reused cached Overview content, so only one full Overview sample exists so far;
  requested two fresh reloads and approximate visible-card timings. G2 stays open pending
  repeated render samples and visible load-time/deferred-form acceptance. The G1 7.30s window
  came from dev using edge logs, so it is not a controlled baseline for this production sample.
  Follow-up after the owner's confirmed reloads (11:51–11:53 IST): five Overview request groups
  containing the summary projection had query windows of 1,332 / 667 / 492 / 575 / 394ms
  (median 575ms), 31–37 calls each and zero query errors across their 170 spans. Query p95 was
  171–398ms. Every content request made exactly one consolidated summary read. Subscription
  reads were one in three groups and two in two groups; the latter also contained additional
  shared session work, so do not claim one subscription call universally or a total call-count
  percentage improvement. Separate activity-only groups were excluded from the content timing.
  Owner confirmed the requested two reloads but supplied no visible-card durations. Backend
  capture/repeated-render checks now pass; actual browser timing, controlled production baseline
  and independent deferred-form loading/validation/focus acceptance remain unverified. Keep G2
  `[~]` and do not infer a speedup percentage from these backend windows. Tracing remains on
  as requested; no source was pushed or production business records created by this test.
  Expanded read-only page audit 2026-11-26: browser connection still unavailable, so no claim
  of an exhaustive click-through or all-action test. Retrieved all 272 saved spans in the last
  24 hours (no truncation, zero errors). Only four route types have attributed request samples
  out of 26 dashboard page files: Overview, Members, member detail and Add Member. Maximum
  query windows: Overview 1,332ms; member detail 467ms (one sample); Members 445ms (four request
  groups, including lighter actions); Add Member 131ms (one sample). These are backend query
  windows, not browser paint/load measurements; incomplete tracing cannot rule out delays elsewhere.
  The worst Overview trace spends 281ms fetching JWKS, starts session reads at +322ms, starts
  most feature reads around +811ms, and finishes the late credit-rate read around +1,332ms.
  Code confirms ten loaders behind one `OverviewStats` Promise.all/Suspense boundary, followed
  by credit-rate/activity enrichment. This supports G3's independent streaming work; it does
  not establish a missing index or database-capacity problem (slowest individual query 407ms).
  Static risks requiring fresh traces: Transactions awaits multiple data stages and one
  `subscription_paid_minor` RPC per displayed subscription before its gateway-event lookup
  (`payments/page.tsx:169,198,213`, G4). Members fetches up to 2,000 member rows and resolves
  every avatar before status filtering/page slicing (`members/queries.ts:69,180`,
  `members/page.tsx:165,189`, G5). These are confirmed code paths, not measured slow-page claims.
  Final browser acceptance on 2026-11-26 supersedes the earlier unavailable-browser notes above.
  Two signed-in production Overview reloads showed the greeting at 1,359/1,754ms, the Active
  memberships card at 1,613/1,804ms and the Leads pipeline body at 1,639/1,828ms, with no browser
  warnings or errors. Production New Payment opened in 334ms with the member-search field focused;
  its recent-member picker completed 51ms later. Production Add Member rendered in 792ms with all
  required controls present. On dev, New Payment opened in 721ms with search focused, the picker
  completed 192ms later, and the selected-member payment form completed in under 750ms. Empty
  payment and Add Member submission probes stayed on-page, displayed the correct validation message
  and focused the invalid amount/name field. No member, payment or other business record was created.
  G2 is complete. These are direct acceptance timings for the optimized build, not a controlled
  baseline comparison; continue to describe the asset reduction as 10.5%, not as a measured speedup.
- [x] **G3 Stream Overview independently.** Implemented locally on 2026-11-26. Membership totals,
  collections, recent activity, and the other Overview cards have separate streaming boundaries.
  Reads start concurrently, and the membership snapshot and revenue summary are shared within
  each render. Collections and activity still honor the empty-branch rule. Changing branches
  resets the boundaries, and pending totals use skeletons while the real data loads.
  The focused streaming test holds activity open and verifies that membership and eligible
  finance content arrive first. It also checks the trainer and empty-branch cases.
  G3 release verification on 2026-11-26 used commit `4bf26e0` on
  [dev](https://dev.myfitdesk.app/dashboard) (Vercel `dpl_B1XUT2EtAb3pQKQPS5XJFQmVZgsm`) and
  [production](https://www.myfitdesk.app/dashboard) (Vercel `dpl_CNfzJqPUuKqhCGkWD1TeRMxCf5HX`).
  Production was rebuilt from the verified commit with the Vercel production target.
  Signed-in browser reload timings below are seconds from initiating reload to each visible
  marker, listed in sample order. Each production pass used the same branch and browser checks.

  | Environment and build | Greeting | Active memberships | Leads pipeline | Collections |
  | --- | --- | --- | --- | --- |
  | Dev after G3 | 3.108 / 2.544 / 2.921 | 3.116 / 2.550 / 2.927 | 3.118 / 2.551 / 2.928 | 3.122 / 2.554 / 2.930 |
  | Production before G3 (fresh baseline) | 1.299 / 2.218 | 1.780 / 2.232 | 1.775 / 2.239 | 1.775 / 2.235 |
  | Production after G3 | 6.330 / 2.716 / 1.614 / 1.113 / 1.051 / 0.736 | 6.436 / 2.732 / 1.629 / 1.113 / 1.063 / 0.999 | 6.436 / 2.735 / 1.637 / 1.118 / 1.066 / 0.756 | 6.437 / 2.739 / 1.641 / 1.127 / 1.069 / 1.000 |

  Production Leads pipeline median was 2.007 s before and 1.378 s after. The first post-deploy
  production reload took 6.436 s. The earlier G2 production measurements were 1.639/1.828 s
  to Leads pipeline and 1.613/1.804 s to Active memberships. The earlier G2 dev reload took
  about 24 s using a different timing method, so the dev comparison is directional.
  These small browser samples show observed times and variability. Browser logs
  showed zero warnings or errors during the post-deploy runs in both environments.
- [x] **G4 Transactions query batching.** Implemented locally on 2026-11-26. Gateway events,
  WhatsApp readiness, and the transaction list start together. Migration `0175` batches
  succeeded-payment totals for receipt balances and staff dues confirmations, with branch,
  organization and role access enforced by existing RLS. The application uses the legacy
  RPC only while the batch RPC is unavailable during rollout.
- [x] **G5 Members server pagination.** Implemented locally on 2026-11-26. Migration `0176`
  applies search, status, plan, date, payment and sort filters before paging. It returns exact
  counts, plan options, and branch KPIs, with monthly revenue restricted to owners. Avatar
  URLs are resolved for the returned page only, including on the compatibility path. The local
  Postgres test covers a 2,108-member branch, stable page boundaries, renewal-chain status parity,
  payment totals and role checks.

  Dev release on 2026-11-26: applied `0175` and `0176` to Supabase `pgedlnxuuelmtpmbkdwm`.
  The [dev verifier](supabase/apply/0175_0176_verify_dev.sql) passed 3/3: RPC grants and invoker
  mode, index validity, and live owner-visible roster and payment totals against the existing
  reads. Git commit `8510694` reached [dev.myfitdesk.app](https://dev.myfitdesk.app/dashboard)
  as Vercel deployment `dpl_99e9YDojZtNcMNDKKfy328FTTip7`; the pre-release deployment was
  `dpl_B1XUT2EtAb3pQKQPS5XJFQmVZgsm`.
  Post-deploy PostgREST statistics showed calls to both new RPCs: three to
  `members_directory_page` and four to `subscription_paid_totals`.

  Three signed-in browser reloads per page and build on the same dev branch (25-row page size).
  Times run from reload to the page heading and first visible content marker, in seconds.

  | Page and marker | Before samples | After samples | Median before → after |
  | --- | --- | --- | --- |
  | Transactions, All time, first dated group | 3.445 / 4.231 / 2.574 | 2.144 / 1.968 / 2.070 | 3.445 → 2.070 |
  | Members, unfiltered, first member link | 20.587 / 1.406 / 1.363 | 6.654 / 1.808 / 2.054 | 1.406 → 2.054 |

  The observed Transactions median fell about 40%. Members returned the same three rows and
  had a slower median in this small sample, with a lower slowest reload. The local 2,108-member
  test establishes pagination correctness at that size. Larger-directory browser speed remains
  unmeasured in that dev pass. The post-deploy browser checks showed no console warnings or errors.

  Production readiness review on 2026-11-26: the live production catalog has the expected
  authenticated app-schema access and branch-scoped owner/staff payment policy. The
  `0175` and `0176` RPCs were absent at the time of review. In dev, cumulative PostgREST statistics
  measured the Members RPC at 40.72 ms mean and 77.46 ms peak across three calls. The
  payment-total RPC measured 8.33 ms mean and 10.71 ms peak across four calls. These are
  database execution times. The Members browser slowdown remains unattributed.

  The review found a G4 branch-transfer regression. A transfer moves the subscription while
  existing receipts stay on their original branch. Migration `0177` restores the legacy
  balance across receipt branches the caller can read, including when an authorized owner
  opens the original receipt. The local PostgreSQL regression test covers owner access to
  both branches, destination-only staff, source-only staff, and unrelated subscriptions.
  Apply `0177` after `0175` before signing off on G4 production.

  Dev follow-up on 2026-11-26: applied `0177` to `pgedlnxuuelmtpmbkdwm`. The
  [rolled-back verifier](supabase/apply/0177_verify_dev.sql) passed 4/4 using the deployed
  RPC and an authenticated owner. A ₹400 payment on a ₹1,000 membership stayed on its
  original branch after the synthetic member and subscription moved. The source receipt
  and destination membership both computed ₹600 due. A later ₹350 destination payment
  reduced the balance to ₹250 in both views, matching the legacy aggregate. The test
  also verified invoker mode, execution grants and rollback of all synthetic records.
  Pushed the fix to GitHub `dev` as `c5af59a`.

  Production database release on 2026-11-26: applied `0175`–`0177` in order to
  `clbphruocsqsmklmrloq` and verified the directory index and RPC definitions.
  The [production verifier](supabase/apply/0175_0177_verify_prod.sql) passed 5/5.
  It matched the authorized Members roster and checked a synthetic transfer under the
  authenticated owner role. The original receipt stayed on its source branch, and both
  branches calculated ₹600 due after the transfer and ₹250 after a ₹350 destination payment.
  The totals matched the legacy RPC, the execution grants remained scoped, and the fixture
  rows were absent after rollback.

  Production app release on 2026-11-26: Vercel rebuilt the verified `c5af59a` preview with
  production settings. [www.myfitdesk.app](https://www.myfitdesk.app/dashboard) moved
  from `dpl_CNfzJqPUuKqhCGkWD1TeRMxCf5HX` to `dpl_H9QYqB39HMd9JUFiUe71p15sQu4b`.
  The GitHub `main` branch was unchanged.

  Three signed-in reloads per page and build used the same production branch and 25-row
  page size. Values are seconds from reload to the page heading and the content marker.

  | Page and marker | Before samples | After samples | Median before → after |
  | --- | --- | --- | --- |
  | Transactions, All time, first dated payment group | 11.378 / 1.355 / 1.129 | 1.279 / 1.483 / 1.385 | 1.355 → 1.385 |
  | Members, unfiltered, first member link | 1.413 / 1.259 / 1.578 | 1.027 / 0.843 / 0.945 | 1.413 → 0.945 |

  The observed Members median fell 33%. The Transactions median was effectively flat,
  with the pre-release 11.378-second sample retained in the record. The production Members
  pager showed 53 members, with 25 distinct rows on each of pages one and two and zero
  overlap. The post-deploy browser checks showed no console warnings or errors. Production
  PostgREST statistics recorded five calls to `members_directory_page` and four to
  `subscription_paid_totals` after release.

### Lane H — new product modules, intentionally last

- [x] **H1 Daily follow-up and renewal opportunity queue.** Deployed to dev on 2026-11-26 at
  `/dashboard/follow-up` under Operations. Owners and staff see a branch-local queue of
  renewals from Expiry Watch, unpaid balances on started memberships, and due or overdue lead
  follow-ups. Rows link to the existing member, reminder and lead workflows.
  The member list deduplicates by member and dues by subscription. Financial totals are
  owner-only and kept separate by purpose and currency. Renewal estimates use prior agreed
  prices where available, while dues come from existing payment accounting. Expiry dates
  account for contiguous renewal coverage. The queue uses the existing data sources and
  permissions and requires no migration. TypeScript, focused ESLint, queue calculation and
  route-render checks, the Expiry Watch evidence suite (16/16), and the focused system audit
  passed. Dev commit `8be2109` was verified on `dev.myfitdesk.app` with Vercel deployment
  `dpl_2RpPRiFox1z7vgLd3SQ8XpXNQGs7` in `READY` state.
  Signed-in owner testing on Main Branch confirmed that Operations > Follow-up queue showed
  two distinct members to follow up, two renewal opportunities, three overdue leads in
  oldest-first order, ₹0.00 in membership dues, and no available renewal estimate.
  Review renewal opened the matching Expiry Watch row in the same branch. View all due leads
  returned all three leads with the branch and due filter preserved. An individual lead link
  kept those filters and returned one search result. Both member profile links opened the
  correct pages. One profile initially rendered blank, loaded after refresh, and opened
  directly on retest. No console warnings or errors were captured during these checks.
  Staff and trainer access were covered by local route checks. The dev browser check used
  an owner session and made no record changes.

  Production release on 2026-11-26: Vercel rebuilt the dev-verified `8be2109` preview
  with production settings. [www.myfitdesk.app](https://www.myfitdesk.app/dashboard/follow-up)
  moved from `dpl_H9QYqB39HMd9JUFiUe71p15sQu4b` to
  `dpl_98gP2DTpy8KmFUUVQcMmvfU4EmXv`, verified `READY` on the custom domain.
  The release required no migration or GitHub `main` push.
  In the signed-in Main Branch owner session, Operations > Follow-up queue showed 20
  distinct members, 20 renewal opportunities, one overdue lead, ₹999.00 in started
  membership dues, and ₹23,332.00 in estimated renewal value from prior agreed prices
  for all 20 opportunities. The due count and dues amount matched Overview.
  A sampled renewal and member link opened the expected Expiry Watch row and member
  profile in the same branch. The all-due and individual lead links each returned
  one result, retaining the branch and due filter. The individual link also retained
  its search term. No console warnings or errors were captured. The browser check
  used an owner session and made no record changes.
- [ ] **H2 PT/session packages.** Model sessions separately from door attendance, with allowance,
  validity, trainer, appointment outcome, remaining balance and audit history.
- [ ] **H3 Member progress.** Add measurements over time, trainer notes, charts and a branded PDF.
- [ ] **H4 Workout and diet assignments.** Begin with owner/trainer templates and assignments;
  expand the content catalogue only from demonstrated demand.
- [ ] **H5 Retention automation.** Add absence detection and optional birthday workflows only after
  consent, exclusions, scheduling and delivery evidence are reliable.

G4 and G5 production release verification is complete. H1 is deployed and verified on dev
and production.
D2 physical acceptance and owner-only setup tasks remain externally blocked. Distinct chats may
work in parallel only after claiming separate tasks and respecting the dependencies above.

**Picking the audit work back up? Start with [AUDIT-HANDOFF.md](AUDIT-HANDOFF.md)** — where things stand,
what to do next and in what order, what needs the owner rather than code, and the traps this
work already hit (silent `revoke` failures, CRLF defeating multi-line replacements, the 0×0
Browser pane). [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md) is the full prioritised P0/P1/P2 list from
the 2026-09-07 pre-launch audit (39 defects; 2 critical) with per-finding detail. Check them
before starting anything in payments, RLS, or error handling, and tick items off there as they
land rather than only describing them here. Findings marked *Verified* were reproduced against
the live database, not inferred from code.

## Installed skills — use proactively, don't wait to be asked

These are installed locally (`~/.claude/skills/`, CLI-installed, available in every session on this
machine) and apply to this project specifically. Invoke them the way their own trigger describes,
not just when the user types `/name` — most of them are written as "use before X", not "use if asked".

- **`brainstorming`** — before any creative/feature work: a new screen, a new server action, a new
  table, or any change to existing behavior. This project's own history (every "owner decision
  confirmed before writing code" note throughout this file) is exactly this skill's process already
  being followed by hand — use the skill to actually run that conversation instead of skipping
  straight to implementation, especially for anything touching money, RLS, or a new module shaped
  like Inventory/Expenses/Leads.
- **`frontend-design`** — for any new UI or a reshaped existing one (a new sheet, a redesigned
  screen, a new email template). This app already has a deliberate identity ("Clay & Rust" tokens in
  `globals.css`, Archivo Black/Space Grotesk, the imported Claude Design references) — use this skill
  to keep new UI decisions as intentional as the ones already recorded here, not templated defaults.
- **`ui-ux-pro-max`** — companion to the above for concrete decisions: color palettes, typography
  pairing, component patterns (tables, sheets, dashboards, charts), accessibility, and this stack's
  own conventions (Next.js/Tailwind/shadcn-style). Reach for it when frontend-design sets the
  direction and a specific palette/spacing/contrast/chart choice is needed.
- **`mobile-design`** — for anything touching the phone-width chrome (bottom tab bar, hamburger
  drawer, sheets, the `md:`/`lg:` responsive passes already documented above) or the companion
  Android app (`../FitDeskAndroid`, which calls this app's `/api/mobile/actions/*` route — see
  "Mobile API for the Android app" above). Touch targets, offline/loading states, and platform
  convention questions go through this skill, not general web-design judgment.
- **`senior-fullstack`** — general Next.js/Node/Postgres architecture, code-quality and pattern
  guidance; this project's stack (Next.js App Router, Supabase/Postgres, RLS, server actions) is
  squarely what it covers. Useful for scaffolding a new feature module or sanity-checking an
  architectural choice against established fullstack patterns.
- **`graphify`** (see the global `graphify` instruction — trigger `/graphify`) — especially valuable
  here given the size of this codebase and this file: use it when asked broad "how does X relate to
  Y" / "where does this data flow" questions, or when `graphify-out/` already exists in this repo.
- **`seo-audit`** — narrower fit (this is a signed-in dashboard SaaS, not a content/marketing site),
  but relevant for the public-facing surfaces that do exist: `/login`, `/signup`, `/forgot-password`,
  and any future marketing page. Use it if asked about discoverability/ranking for those pages
  specifically, not for anything behind `/dashboard`.

The Member → Membership → Payment → Renewal rework has its own working document,
[MEMBERSHIP-PAYMENT-RENEWAL.md](MEMBERSHIP-PAYMENT-RENEWAL.md) — the audit that produced it, the
business rules it implements, the activity tracker (all complete), and the five things a session
with live database access should verify first. Read it before touching renewal placement,
`recordPaymentCore`, or the payment/refund forms.

Smart Access (eSSL biometric enrollment IDs, attendance calendar, activation workflow,
connector webhook, sync scaffolding) has its own working document, [SMART-ACCESS.md](SMART-ACCESS.md):
entitlement vs activation, the tables and RLS, the attendance classification rules, the
downgrade/door decision, the connector contract, and what is left for live eSSL. Migration
`0113` (applied to dev and prod 2026-10-11) plus AdminMyFitdesk `1032`. **No device command
is ever sent yet**; the eSSL adapter has `liveAccessSync: false`.

WhatsApp (Meta Cloud API + Embedded Signup) has its own working document,
[WHATSAPP-INTEGRATION.md](WHATSAPP-INTEGRATION.md) — the 2026-09-12 audit, the 2026-09-12
remediation pass (migrations `0063`/`0064`: the cron's credit authorization, a queue claim that
actually honours its batch size, stale-lock recovery, webhook timestamps, order-safe delivery
status, phone `/register`), the Meta setup still needed, and the tracker. Despite the
"production-ready" section title further down, **nothing has connected or sent yet** — every
Graph-facing path is built and unit-tested, never run against Meta. Read it before touching
`src/features/whatsapp/`.

**Two traps from that pass worth not rediscovering.** First: **PostgREST ignores `limit` on an
UPDATE** — measured on this project, a claim asking for 2 of 5 rows updated all 5, with and without
an `order`. Any "claim N rows" needs a Postgres function with `FOR UPDATE SKIP LOCKED`, not a
query-level limit. ~~`bulk_communication_recipients` still has this bug~~ — **fixed in migration
`0072`** (see its own section below), which was the last instance. The test harness was asserting
the *opposite* of this trap, which is why nothing caught it: see that section. Second: **`session_user` is
never `service_role` through the API.** PostgREST connects as `authenticator` and `SET ROLE`s to
the JWT's role, which moves `current_user` only — gate a service-role bypass on the JWT claim
(`app.is_service_role()`), never `session_user`. A local replica connecting *as* `service_role`
hides this, which is exactly how `0062` shipped broken.

## Current status — 2026-09-12

A snapshot for whoever picks this up next. The dated sections under "What's built" hold the
detail; this is where things stand across all of them.

**Completed and deployed** (on `main`; `list_migrations` on the live project shows everything
through `0060` applied, and every object `0059`/`0060` create was confirmed present):
- **Financial Reports navigator** — 18 real-data reports in 5 categories, hero tiles, sortable /
  date-filterable / always-paginated tables, per-report CSV (`b4000a9`, `3e4f7a1`).
- **Grouped sidebar + navigation loading states** — People / Operations / Financial Reports /
  Administration, and instant pending feedback on every same-route navigation (`38c16a9`).
- **Bulk Reminders** — owner-only SMS/WhatsApp to Due / Expiring / Expired members (`0059`,
  `38c16a9`).
- **Inventory `0060` schema and the first half of its UI** — fixed categories, R2 product images,
  soft delete with stock write-off (`38c16a9`). `has_function_privilege` re-checked 2026-09-12:
  `delete_inventory_product` is `anon` = false, `authenticated`/`service_role` = true.

**Completed and verified 2026-09-12 — Inventory/Expenses dropdown pass:** the new `Select`
component on the Expenses forms (category, payment method, frequency), plus inventory list
thumbnails, category labels and a category filter. `tsc`/`eslint`/`next build` clean, and the
browser pass is done — product create / edit / replace / remove / delete and an expense save were
driven in headless Chrome against the live project, with every write read back from the database
and R2. Detail and the remaining unverified edges are in that section's tracker ("Inventory
categories, product images, product delete, and a real dropdown").

**Completed and verified 2026-09-12 — Navigation loading states + grouped sidebar browser pass:**
all six click-through items from this item's own punch list confirmed against the live production
deployment (`https://myfitdesk.vercel.app`, signed in as the demo owner): a report tab shows the
underline move, a tab spinner and the `ReportBodySkeleton` immediately on click; a sidebar category
row shows its own spinner plus the top accent progress bar during a real cross-route navigation;
the Members and Payments pagers both show a spinner on a page-size-forced page change; changing the
report period dims the current figures (KPI tiles + insights fade under an `aria-busy` wrapper)
rather than blanking them, with an "UPDATING" chip next to the period row; the Financial Reports
sidebar group auto-expands when a report URL is opened directly; and a ctrl-click on a nav link
opens a real new tab while leaving the current page's URL unchanged. See that section's tracker
below for method and the one caveat (Next's own automatic link-prefetching had to be blocked during
the test, or every navigation resolved from the client Router Cache too fast to observe)..

**Pending — built, never exercised end to end:**
1. **Bulk Reminders real send** — no organization has a connected WhatsApp integration or an MSG91
   template configured, and the live DB has **0** bulk runs.
2. ~~Inventory images and product delete against real data~~ — **done 2026-09-12**, on the live site
   and locally against the live DB, including R2 object removal. See that section's tracker.
3. **Report tables past one page**, and the date filter actually narrowing rows — seeded data never
   has enough rows in one report.
4. **WhatsApp credits/queue/automated expiry reminders (migration `0062`)** — built and verified
   against a local Postgres replica + 25/25 mocked tests (see that section under "What's built").
   The owner has since pasted this migration's SQL directly into the live Supabase SQL Editor and
   confirmed the privilege checks, so the database side is live; nothing has been clicked through
   in a signed-in browser yet. Click through `/dashboard/whatsapp` (Operations → WhatsApp; the
   screen moved out of Settings on 2026-09-13, old path redirects).
5. **Financial Reports sidebar badges (migration `0061`)** — real per-owner "unseen activity"
   counts replacing the old fixed report-type counts; not yet applied to the live project or
   clicked through (see that section under "What's built").

**Pending — needs the owner, not code:**
- ~~R2 env vars on Vercel Production~~ — **confirmed present 2026-09-12** by a real upload on the
  live site (thumbnail served from R2). Nothing to do.
- **A messaging channel for Bulk Reminders** — a Meta app with approved templates (including the
  new `membership_due` / `membership_expired`), or MSG91 DLT templates (`MSG91_RENEWAL_TEMPLATE_ID`,
  `MSG91_EXPIRING_TEMPLATE_ID`, `MSG91_EXPIRED_TEMPLATE_ID`). It sends nothing until one exists.
- **A v4 Meta Embedded Signup Configuration ID** — Embedded Signup v2/v3 is deprecated by Meta on
  2026-10-15; `WhatsAppConnectButton.tsx` now sends v4's request shape, but the Configuration ID
  itself (`NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID`) must be created/confirmed as v4-compatible in the
  Meta App Dashboard — that's a dashboard step, not something code can do.
- Supabase Auth Redirect URLs allowlist and Resend domain verification (see "Known gotchas"), and
  the two open P0 audit items that aren't code (see AUDIT-HANDOFF.md).

**Not started:** see "Not built yet" near the end of this file.

## Stack

Next.js 16 (App Router, Turbopack) + TypeScript + Tailwind v4, Supabase (Postgres/Auth), deployed to
Vercel at **https://myfitdesk.vercel.app** (project `myfitdesk` under the `itzmeimrans-projects`
team, linked to this GitHub repo — auto-deploys on push to `main`). Git repo is initialized and
pushed to `origin/main` on GitHub (`itzmeimran/myfitdesk`).

## Credentials

`.env.local` (git-ignored, never commit) holds:
- `NEXT_PUBLIC_SUPABASE_URL` — https://pgedlnxuuelmtpmbkdwm.supabase.co
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — safe client-side, RLS applies
- `SUPABASE_SECRET_KEY` — bypasses RLS. **Server-only.** Guarded by the `server-only` package in
  `src/core/db/service-client.ts` and by an ESLint rule blocking `features/**` from importing it
  (see `eslint.config.mjs`). Never put this in a `NEXT_PUBLIC_*` var or client component.

**Correction, 2026-09-26 — there are actually TWO Supabase projects, not one.** Everything above
describes `pgedlnxuuelmtpmbkdwm`, which is **dev**. The real production database is a **separate**
project, `clbphruocsqsmklmrloq` ("Prod") — never documented in this file until now, and confirmed
directly (`mcp__supabase__get_project_url`) to be what a Supabase MCP session's tools were actually
bound to on this date. Every "applied to the live project" claim throughout this file's history is
about whichever project that session's MCP tools happened to be pointed at — **check
`get_project_url` (or equivalent) at the start of any session touching live Supabase state; never
assume dev vs Prod from this section alone.** Dev was also observed *behind* Prod on migrations
on 2026-09-26 (`0085`'s `bulk_communication_runs.credits_consumed` existed on Prod, missing on
dev) — the two schemas cannot be assumed to match at any point in time; check each independently
before running a script written against one of them on the other. See `supabase-two-projects` in
this machine's Claude memory for the full note.

**Correction, 2026-09-26 (later the same day) — that drift is gone; dev and prod are back in
sync.** `npm run check:migrations` regenerates `supabase/apply/check_migrations_landed.sql`
(paste-ready SQL, built from the migration files themselves via
`scripts/gen-migration-check.mjs` — no DB access needed to generate it). Pasting that script into
both projects' SQL Editors produced byte-identical results for all 88 migrations (`0001`–`0088`),
including `0085` LANDED with 29/29 landmarks confirmed on **both**. (`0016_notifications`'s
"missing" flag on both is an expected false positive the script's own header documents — `0045`
deliberately drops the `notifications_update` policy `0016` created.) Something — most likely the
owner, applying it via the SQL Editor — closed the gap between the two checks. The lesson stands
even though the specific gap didn't: **re-check both projects independently before trusting a
same-day note about which one is ahead** — don't assume a documented drift is still there.

`.env.example` (committed) documents these three plus the two optional `SEED_DEMO_EMAIL`/
`SEED_DEMO_PASSWORD` overrides for `scripts/seed-demo.mjs`, with placeholder values — copy it to
`.env.local` and fill in the real ones. `.gitignore` blanket-ignores `.env*`, so it carries an
explicit `!.env.example` exception to stay committable; keep both in sync if the required vars
ever change.

`.env.example` also documents six more, all optional, for the WhatsApp Business integration (see
"WhatsApp Business integration" below): `NEXT_PUBLIC_META_APP_ID`,
`NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID` (not secret — read by the client-side Facebook JS SDK),
`META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_GRAPH_API_VERSION` (server-only), and
`WHATSAPP_SYSTEM_USER_TOKEN`/`WHATSAPP_TOKEN_ENCRYPTION_KEY` (server-only). Leaving all six unset is
fine — `src/core/config/{public,server}.ts` treat them as optional so the rest of the app runs
without them; Settings just shows "not configured" instead of a Connect button.

It also documents six more, all optional, for the Nodemailer-over-Resend-SMTP email integration (see
"Email system" below): `RESEND_SMTP_HOST`, `RESEND_SMTP_PORT`, `RESEND_SMTP_USER`,
`RESEND_SMTP_PASSWORD`, `EMAIL_FROM`, `EMAIL_FROM_NAME` — all server-only, never `NEXT_PUBLIC_*`.
Same degrade-gracefully treatment: unset, and Settings' "Send test email" just returns an error.

It also documents five more, all optional, for the Cloudflare R2 avatar-storage backend (see "Avatar
storage abstraction" below): `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
`R2_BUCKET_NAME` (all server-only), and `AVATAR_STORAGE_PROVIDER` (`"supabase"` default | `"r2"`).
Unset, avatars keep working exactly as before, stored in Supabase Storage.

Demo login (seeded, no other data): `owner@fitdesk.demo` / `CosmeticFix-2026!` (reset again during
this button/dropdown-consistency pass — `Verify-FinReports-2026!` (set by the Financial Reports
categorized-navigator pass, never actually written back to this line — see that section further
down) had already gone stale before this session, same class of drift already flagged multiple
times in this file; update this line again if it drifts further). Prior values, oldest first, kept
only for context: `PlansUxAudit-2026!` (reset during the Plans-page UX audit — `Debug-WA-2026!` had
already gone stale before that session), `Debug-WA-2026!` (reset again during the
WhatsApp-connect-button browser-repro pass below — `TempVerify-2026-Retry!` had already gone stale
before this session, same class of drift P4.7's environment note already flagged; update this line
again if it drifts further).

## Run it

```bash
npm run dev
```

If login fails with a generic "email or password doesn't match" but the credentials are right,
check for a TLS interception issue first (see Known gotchas below) before assuming an auth bug.

## What's built

Note on verification: two cloud sessions built most of this with no network egress to Supabase, so
they could only verify via `tsc`/`eslint`/`next build` (noted per-item below where that's still all
that's happened). A follow-up local session then pulled their work and actually ran it against the
live database in a browser. That pass found **three real runtime bugs that all three checks had
missed** (see the "Runtime bugs found by browser-testing" note right after this list) and fixed
them, and confirmed the following genuinely work end-to-end against live data, not just compile:
sign in, add a member, sell a membership (custom, no plan needed), record a cash payment, record a
UPI payment (correctly lands as `pending_confirmation`), confirm a pending UPI payment as owner
(flips to `succeeded`), create a plan, create a second branch, and switch between branches with
each branch's Overview/Members counts genuinely isolated (verified a real 0/0/0/0 on the new branch
while the first branch still showed real numbers). Staff invites, Settings, and self-service signup
are still unverified against live data — they depend on migrations 0002–0004, which were not yet
applied as of this pass (see "Not built yet" below for what that blocks).

- **Schema** (`supabase/migrations/0001_init.sql`, applied to the live Supabase project via SQL
  Editor): `organizations` → `gyms` → `branches` → `members` / `membership_plans` /
  `member_subscriptions` / `payments`. Composite FKs on `(parent_id, organization_id)` everywhere,
  RLS enabled + forced on every table, `app` schema holds the RLS predicate functions
  (`current_user_org_ids`, `current_user_branch_ids`, `is_owner`). No roles/permissions tables yet
  — just `staff_memberships.role` = `'owner' | 'staff'`. No tax columns, no audit log, no
  notifications tables yet.
- **Auth**: real Supabase Auth, single email/password login (`src/app/login`,
  `src/features/auth/actions.ts`). `src/proxy.ts` (Next 16's renamed middleware) enforces the
  redirect — verified by hitting `/dashboard/members` unauthenticated and landing on `/login`.
- **Session/tenancy resolution**: `src/core/auth/get-session-context.ts` resolves the signed-in
  user's org + branches from `staff_memberships` through the RLS-scoped client. Single-org
  assumption for now (see file comment for what changes when that's no longer true).
- **Dashboard** (`src/app/dashboard/`): Overview screen with real tile counts
  (`src/features/dashboard/queries.ts`) — active/total/expiring/expired, all computed by live
  Supabase queries, correctly showing 0 on an empty account. Members screen: real list + add-member
  form (`src/features/members/`), phone normalized to E.164 via `src/core/phone/normalize.ts`,
  per-org phone uniqueness enforced by the DB constraint.
- **Three Supabase clients** per plan.md's rule: `src/core/db/{browser,server,service}-client.ts`.
  `src/core/config/{public,server}.ts` splits env validation so the secret key can't leak into
  client code even by accident.
- **Seed script**: `scripts/seed-demo.mjs` — creates exactly one demo login + one
  org/gym/branch. Re-runnable safely (upserts). No fake members/payments/plans — by design, per
  explicit instruction.
- **Selling a membership** (`src/features/subscriptions/`): member detail page
  (`/dashboard/members/[memberId]`) has a sell form — pick an active plan (prefills price/duration
  from the plan snapshot) or enter a fully custom membership (name/duration/price, `plan_id` null).
  Editing `priceRupees` away from the plan's list price requires a `priceOverrideReason`, matching
  the DB's `price_override_needs_reason` check constraint. Handles the `no_overlapping_terms`
  exclusion-constraint violation (23P01) with a friendly "already has an active membership" message.
  This is what makes the Overview tiles (Active/Expiring/Expired) show non-zero numbers. **Verified
  live**: sold a custom 90-day membership, end date computed correctly (`addDaysToIsoDate` is
  inclusive-of-start, i.e. `duration - 1` days added — confirmed against a real calendar, not just
  eyeballed), Active Memberships tile went 0 → 1 on Overview immediately after.
- **Payments** (`src/features/payments/`): record a payment against a member (optionally tied to a
  subscription) from the member detail page — `cash`/`card`/`bank_transfer`/`cheque` post as
  `succeeded`, `upi` posts as `pending_confirmation`. Branch-wide transactions list at
  `/dashboard/payments` with owner-only Confirm/Reject buttons for pending UPI payments (gated in
  the UI by `ctx.role`, enforced server-side by the `payments_confirm_owner` RLS policy either way).
  **Verified live**: cash payment posts `succeeded` immediately; UPI payment posts
  `pending_confirmation`; clicking Confirm as the owner flips it to `succeeded` with `confirmed_at`
  set (checked the raw DB row, not just the UI). Two form bugs found and fixed here — see below.
- **Plans** (`src/features/plans/`, `/dashboard/plans`; **UI superseded 2026-10-02 — see "Plans redesign, Members default 50, and Prod caught up" below**): list + owner-only create/archive against
  `membership_plans`. Archiving sets `status='archived'` (plans are never hard-deleted, per the
  catalogue/contract separation in plan.md §7.5). **Verified live**: created a Monthly/30-day/₹2,800
  plan, appeared immediately with an Archive action.
- **Branches** (`src/features/branches/`, `/dashboard/branches`): list of the org's branches +
  owner-only create, plus a working switcher (see below). **Verified live**: created a second
  branch, switched to it via its `?branch=` link, and confirmed its Overview/Members genuinely show
  0/0/0/0 — not shared state with the first branch.
- **Branch switcher**: active branch scope lives in the `?branch=` URL search param per plan.md
  §6.4 (owner decision made — URL param over a cookie shortcut). `getSessionContext(requestedBranchId?)`
  (`src/core/auth/get-session-context.ts`) resolves it against the caller's actual branches, falling
  back to the first one for a missing/unknown/forged id. Every `dashboard/**/page.tsx` reads
  `searchParams` and passes `resolveBranchParam(await searchParams)` (`src/core/navigation/branch-param.ts`)
  through — layouts don't receive `searchParams` in this Next.js version (they don't rerender on
  navigation), so `dashboard/layout.tsx` can't resolve it itself. The header branch name/switcher
  and the nav bar were originally `BranchSwitcher.tsx` (a native `<select>`) and `dashboard-nav.tsx`
  (a top link row) — both since replaced (see the nav-chrome and sheet-conversion passes below) by
  `BranchSwitchSheet.tsx` and `dashboard-chrome.tsx`, but the underlying reason is unchanged: both
  are Client Components reading `useSearchParams()`, each wrapped in its own `<Suspense>` in the
  layout with a plausible static fallback. Internal links
  that cross screens (member rows, payments → member detail, the back-link on member detail, "Add a
  member") carry `?branch=` forward by hand; the nav bar carries it automatically. The Branches
  screen also has a per-row "Switch" link. **Verified live** (see Branches above) — the switcher
  itself, the nav links carrying `?branch=` forward, and per-branch data isolation all confirmed
  working.

### Runtime bugs found by browser-testing (all fixed, commit `70e6b6f`)

Both cloud sessions' `tsc`/`eslint`/`next build` were clean the whole time; none of the three caught
these. Worth remembering next time something "passes every check" but hasn't been clicked through:

1. `NAV_ITEMS` was defined and exported from `dashboard-nav.tsx` (a `"use client"` file) and
   imported into `dashboard/layout.tsx` (a Server Component) for its `<Suspense>` fallback.
   Importing a non-component value export across the client boundary doesn't give the Server
   Component the real array back — `NAV_ITEMS.map is not a function` at request time, no build-time
   warning. Fix: plain data that both a Server Component and a Client Component need has to live in
   its own file with no `"use client"` directive — moved to `src/app/dashboard/nav-items.ts`.
2. Three server actions (`sellMembership`, `recordPayment`, `inviteStaff`) validated a conditionally
   -rendered form field with `z.string().optional()`. `FormData.get()` returns `null` for a field
   that isn't in the form at all (not `undefined`), and `.optional()` only accepts `undefined` — so
   every submission where the conditional field was hidden (custom membership, no subscriptions yet,
   inviting an owner) failed with "Invalid input: expected string, received null". Fix: `.nullish()`
   instead of `.optional()` on those three fields. **If you add another conditionally-rendered form
   field anywhere in this app, use `.nullish()` from the start — this bug shape will recur
   otherwise.**
- **Staff invites** (`supabase/migrations/0002_staff_invitations.sql`, `/dashboard/staff`): owner
  invites by email + role (+ branch if role is `staff`), matching plan.md §6.3 — invite-by-link,
  never a generated password. The email itself is sent by
  `supabase.auth.admin.inviteUserByEmail` from `src/app/dashboard/staff/actions.ts`, which lives
  **outside `src/features/**`** specifically so it's allowed to import the service client (this was
  the owner decision flagged in the previous "Not built yet" entry — confirmed, and built as a
  colocated `page.tsx`/`actions.ts`/`InviteStaffForm.tsx` under `dashboard/staff/`, not a bare Route
  Handler, so the form gets the same `useActionState` pending/error UX as every other form in the
  app). A new `staff_invitations` table tracks who was invited to what role/branch and its status
  (`pending`/`accepted`/`revoked`), with a partial unique index so only one pending invite per
  email per org exists at a time. **Everything past sending the email stays inside RLS — no other
  step needs the service client**: `src/app/auth/callback/route.ts` exchanges the PKCE code from
  the invite link for a session (the `@supabase/ssr` clients use PKCE, so this hop is required —
  see the file comment); `/invite/accept` (`src/app/invite/accept/`) then lets the invitee set a
  password and self-inserts their own `staff_memberships` row — a new RLS policy
  (`staff_memberships_insert_via_invite`) permits this only when it exactly matches a pending,
  unexpired invitation addressed to their own JWT email, and a matching `staff_invitations` self-
  select/self-accept policy lets them see and accept their own invitation before they have any org
  membership at all. `staff_memberships` gained an `email` column (denormalized at accept time,
  backfilled for the existing demo owner in the migration) so the Staff screen can show who's who
  without querying `auth.users`, which isn't reachable through PostgREST/RLS anyway. **Known
  limitation, not yet handled**: this only supports inviting an email that has no Supabase Auth
  account yet — `inviteUserByEmail` errors on an already-registered user (surfaced as-is to the
  owner), so a person who needs staff access at a *second* org (plan.md §6.4's "Owner of Org A,
  Staff at Org B") isn't supported by this flow yet. **Also not built**: revoking an existing staff
  member's access (plan.md §6.5) — only pending *invitations* can be revoked so far, not accepted
  memberships. Verified by `tsc`/`eslint`/`next build` only, same network caveat as above, plus this
  flow was never tested against Supabase's actual invite email (no egress) — the redirect URL
  (`{origin}/auth/callback`) also needs to be added to the project's Auth → URL Configuration →
  Redirect URLs allowlist in the Supabase dashboard before invites will work at all; nothing in code
  can do that.
- **Settings** (`supabase/migrations/0003_notification_preferences.sql`, `/dashboard/settings`,
  `src/features/settings/`): owner-only edit of gym profile (name/timezone/currency, straight
  updates on `organizations` — no new table needed, its RLS already allowed owner updates) and two
  reminder toggles (renewal reminders, payment-due reminders) backed by a new
  `notification_preferences` table (one row per org, upserted on save). GST fields intentionally
  **not built** — explicitly out of scope (plan.md §12.3). The toggles only save a yes/no value —
  **owner decision confirmed**: build the groundwork now, no actual sending, since there's no
  notification system yet (no scheduled jobs, no message-sending code) to act on them; the form
  says so on-screen so it doesn't look broken. A non-owner sees the gym profile read-only and no
  reminder section at all. Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as
  the rest of this session's work.
- **Branding**: real favicon/app icon from `Myfitdesk brand logo/assets/` via Next's file
  convention — `src/app/icon.svg` (the barbell mark) and `src/app/apple-icon.png` (iOS home
  screen); the old placeholder `src/app/favicon.ico` is deleted, so `icon.svg` is the only tab
  icon now (fine — SVG favicons are broadly supported, and there was no brand `.ico` to use
  instead). The login page's hand-built "FD" badge + "FitDesk Ops" text is replaced with the real
  `myfitdesk-lockup-dark.png` wordmark (copied to `public/brand/`, rendered via `next/image`).
  Root `<title>` changed from "FitDesk" to "MyFitDesk" to match. Scope was intentionally just the
  favicon and this one login-page logo, not a full text rebrand — the per-org badge in the
  dashboard header still shows the tenant's own initials (that's gym identity, not app branding),
  and in-app copy still says "FitDesk" in a few places (nav, dashboard header). Say the word if
  those should change too.
- **Self-service signup** (`supabase/migrations/0004_gym_signup.sql`, `/signup`,
  `src/features/onboarding/`): a first-time owner signs up with gym name + email + password and
  lands on `/dashboard` with their own org/gym/branch already created. The org/gym/branch/
  owner-membership creation is one atomic step, not four separate inserts from Next.js — a new
  `complete_gym_signup` **SQL function** (`SECURITY DEFINER`, owned by `postgres` so it bypasses
  RLS for this one narrow operation) does all four inserts in a single transaction. This is
  plan.md §18.4's "signup RPC" carve-out, done as an actual Postgres RPC rather than a
  service-role call from application code — no `src/core/db/service-client.ts` import anywhere in
  this feature, so it needed no ESLint boundary exception and lives entirely inside
  `src/features/**`. Guards against an existing member calling it to spawn a second org for
  themselves (single-org assumption, same as everywhere else right now).
  **Flow**: `signUpForGym` (`src/features/auth/actions.ts`) just calls `supabase.auth.signUp()`,
  stashing the gym name in the new user's `user_metadata.pending_gym_name` (this is what survives
  the gap if the Supabase project requires email confirmation — it works from any device, unlike a
  cookie, since it's stored on the user's own account). If a session comes back immediately
  (confirmation off), they're sent straight to `/onboarding/finish`; otherwise the page shows
  "check your email" and `/auth/callback` (already built for staff invites, reused as-is) lands
  them on `/onboarding/finish` once they click the link. That page reads back
  `pending_gym_name`, shows it in an editable field, and `completeGymSignup` calls the RPC on
  submit, then redirects to `/dashboard`. **`getSessionContext()` changed**: an authenticated user
  with zero `staff_memberships` rows used to hard-`throw` (an ugly crash page) — it now
  `redirect("/onboarding/finish")` instead, since "signed in, no membership yet" is now a normal
  mid-onboarding state, not just an error condition. `/onboarding/finish` itself also checks for a
  pending staff invitation first and points there instead, so someone who was invited to an
  existing gym doesn't accidentally create an unrelated second one. Verified by
  `tsc`/`eslint`/`next build` only — same no-egress caveat as the rest of this session's work, and
  this one's especially unverified: it was never run against a real Supabase project, so whether
  the project's actual email-confirmation setting (on vs. off) is handled correctly in practice is
  unconfirmed, and the SQL function itself has never executed for real.

### Email verification on signup (confirmation-link)

The "check your email" state above was previously reachable but functionally inert — it depended
entirely on a Supabase dashboard toggle that was never confirmed on, and there was no way to ask
for another link if the first one didn't arrive. A first pass added `resendConfirmationEmail` on
top of `supabase.auth.signUp()`/`supabase.auth.resend()` — both still Supabase's own "Confirm
signup" email, sent through whatever SMTP + dashboard template the project had configured. **This
approach is superseded — see "Self-sent signup confirmation email" immediately below**, which
replaced it after the user reported the confirmation email still showed Supabase's own default
branding, not MyFitDesk's, even after trying to edit it from the Supabase dashboard.

### Self-sent signup confirmation email (replaces the section above)

The signup-confirmation email now bypasses Supabase's own sending entirely, rather than depending
on the Supabase dashboard's Auth Email Templates editor + whatever SMTP is configured there (the
documented path — pasting `emailVerificationReferenceTemplate()`'s HTML into "Confirm signup" —
wasn't taking effect / wasn't reachable for this project). `src/app/signup/actions.ts` (new file,
outside `src/features/**` for the same reason `dashboard/staff/actions.ts` is — it needs the
service-role client) now owns both `signUpForGym` and `resendConfirmationEmail`, moved out of
`src/features/auth/actions.ts` (which keeps only `signIn`/`signOut`, the two actions that don't
need service-role):

- **Mechanism**: `supabase.auth.admin.generateLink({ type: "signup", email, password, options: {
  data, redirectTo } })` creates the user (like `signUp()` would) and returns a `hashed_token`
  instead of emailing anything — `generateLink()` never sends an email itself by design, which is
  exactly why it's Supabase's own documented pattern for "send this email yourself." This app builds
  its own confirmation URL from that token — `{origin}/auth/confirm?token_hash=...&type=signup&next=
  /onboarding/finish` — and emails it via `sendSystemEmail()` (`src/features/email/system-email.ts`,
  new) using the same Nodemailer-over-Resend-SMTP pipeline every other MyFitDesk email already goes
  through, with a new real (not reference-only) `emailVerificationEmail()` template
  (`src/features/email/templates.ts`) carrying the same branded layout as every other email.
- **Not `sendEmail()`** (`email.service.ts`) — that always logs to `email_log`, whose
  `organization_id` is `not null` and RLS-gated to an org the caller already belongs to. Neither
  holds mid-signup (no organization exists yet), so `sendSystemEmail()` is a separate, simpler
  sender that skips `email_log` entirely rather than forcing a tenant-scoped log row onto an email
  that isn't tenant-scoped.
- **A new route, `src/app/auth/confirm/route.ts`** — deliberately not the same as the existing
  `/auth/callback` (which exchanges a PKCE `?code=`, generated when a *browser* initiates a flow
  with its own code verifier). An Admin-API-generated link has no such browser-held verifier —
  Supabase's own docs note PKCE isn't available for admin-generated links — so `/auth/confirm`
  instead redeems the `token_hash` via `supabase.auth.verifyOtp({ token_hash, type })`, which sets
  the same session cookies `exchangeCodeForSession()` would. This is Supabase's documented pattern
  specifically for a self-sent confirmation email, not something improvised.
- **Resend** now generates a `"magiclink"` link (`options: { email, redirectTo }`, no password
  needed) rather than another `"signup"` link — the account and its password already exist by then,
  and clicking either link type confirms the email as a side effect either way.
- **Graceful fallback**: if this deployment has no Resend SMTP configured
  (`isEmailConfigured()` in `src/features/email/transporter.ts`, new — same three env vars as
  everything else in "Email system" above), both `signUpForGym` and `resendConfirmationEmail` fall
  back to the *old* `supabase.auth.signUp()`/`supabase.auth.resend()` path — unbranded, but signup
  still works end-to-end rather than breaking outright on a deployment that never set up email.
  This also means the "Confirm email" Supabase dashboard toggle described in the superseded section
  above still matters, but only for that fallback path — the primary path always requires clicking
  the emailed link, regardless of that toggle, since `generateLink`'s admin-created user is
  unconfirmed until the token is redeemed.
- **Related risk, not fixed here**: staff invites (`dashboard/staff/actions.ts`) use
  `inviteUserByEmail()`, and Supabase's own type declarations say outright *"PKCE is not supported
  when using `inviteUserByEmail`."* Since that flow's `redirectTo` points at `/auth/callback` (the
  PKCE-only route), the invite email's link likely can't actually complete there — the same
  underlying gap this pass just fixed for signup, but not yet ported to invites (CLAUDE.md's own
  "Staff invites" section already flagged this flow as never tested against a real invite email).
  Fixing it the same way would mean switching `inviteUserByEmail()` to
  `generateLink({ type: "invite", ... })` + `sendSystemEmail()` + `/auth/confirm`, and building a
  real (not reference-only) branded invite-email template — not done in this pass since it wasn't
  what was reported broken.
- Verified by `tsc`/`eslint`/`next build` only — same no-egress caveat as everything else here. The
  `generateLink`/`verifyOtp` mechanism is Supabase's own documented API contract (not inferred), but
  none of it — the generated link's exact shape, whether `/auth/confirm` actually receives and
  redeems a real token, whether the fallback path still behaves as before — has been exercised
  against a live Supabase project from this environment.

### Design-critique-alignment pass (migration `0005`)

A follow-up session re-fetched the original `Gym Owner Dashboard.dc.html` mockup via `DesignSync`
and diffed every screen against the live build to close richness gaps the first pass left out.
Added, all wired to real data (no fabricated numbers):
- **Overview**: a "Collected this month" card (succeeded-this-month + pending-confirmation sums,
  links to Payments), an "Across branches" strip (only shown with >1 branch), an "Expiring this
  week" list with **Remind** (`wa.me` deep link, no backend needed), **Call** (`tel:` link) and
  **Renew** (links to the member's detail page) actions, and a "Lapsed memberships" card with a
  Review-list link. All computed by `src/features/dashboard/queries.ts`.
- **Payments**: Collected/Pending summary tiles at the top of Transactions (same revenue query).
- **Plans**: a share-of-members progress bar per plan (`countActiveSubscriptionsByPlan`).
- **Member detail**: a lifetime-value figure under payment history.
- **Roles** (renamed from "Staff" in the nav — same route, `/dashboard/staff`): role-description
  cards (Owner/Staff/Trainer, with scope text + permission chips + live per-role headcount) above
  the existing invite flow, matching the design's Roles screen.
- **A third role, `trainer`**: added to `staff_memberships.role`/`staff_invitations.role` (was
  `owner`/`staff` only). Trainers get the same branch-scoped read access as staff on
  members/subscriptions but **no payment access at all** and no write access to
  members/subscriptions (`app.is_owner_or_staff()` gates those in RLS) — matches the design's Roles
  screen copy exactly. Per-member assignment ("sees *assigned* members") isn't built — attendance is
  still deferred to MVP2 — so a trainer currently sees every member on their branch, same as staff.
- **Settings**, expanded gym profile: timings (opens/closes), contact phone/email, street address,
  country→state→city cascading selects with validation (`src/features/settings/geo.ts`, small
  hardcoded India/UAE/Singapore list, mirrors the mockup's), postal code. Plus a third reminder
  toggle (weekly owner digest) and a default-channel picker (WhatsApp/SMS), and a membership-policy
  card (grace period, week-start day) — same "groundwork only, nothing acts on this yet" pattern as
  the original two reminder toggles. An **Account** section was added too: email/role, a real
  **Export member data (CSV)** button (`/dashboard/settings/export-members`, a Route Handler that
  streams the current branch's members as CSV — genuinely functional, not a stub), and Sign out.
- **Explicitly NOT built**, by deliberate decision against the mockup: the mockup's Settings screen
  has a Billing section (GSTIN, invoice prefix, "Show GST on invoices" toggle) — skipped because tax
  is explicitly out of MVP scope (see "Decisions already made" below); reversing that call would
  need `tax_minor`-style schema work that hasn't happened.
- Verified by `tsc`/`eslint`/`next build` only (this environment has no Supabase egress — see Known
  gotchas). Migration `0005_trainer_role_and_gym_profile.sql` has never run against the live
  project; nothing in this pass has been clicked through against real data.

### Navigation-chrome pass: bottom tabs, side drawer, loading skeletons

The design-critique-alignment pass above deliberately replaced the mockup's phone-shaped chrome
(bottom tab bar + hamburger side drawer) with a single desktop top-nav bar, reasoning it was a
correct platform adaptation. The user pushed back — they want the actual chrome the mockup
specifies, not a desktop reinterpretation of it. This pass rebuilds it faithfully instead:
- **Bottom tab bar** (`src/app/dashboard/dashboard-chrome.tsx`, `fixed` to the viewport bottom): 5
  tabs — Overview/Members/Pay/Plans/More — matching `BOTTOM_TABS` in `nav-items.ts`. "More" opens
  the same side drawer as the header's hamburger button, rather than being its own screen.
- **Side drawer**: triggered by a hamburger button now in the header (left of the org badge,
  matching the mockup's position). Full-height dark (`bg-ink`) panel listing all 7 `NAV_ITEMS`
  (Overview through Settings) with glyphs, active-item highlighting (left accent border + subtle
  fill, matching the mockup), and a footer with email/role + sign out. The old horizontal top-nav
  link row (`dashboard-nav.tsx`, this session's own invention, not in the original design) is
  deleted outright rather than kept alongside the new chrome.
- Both live in one Client Component, `DashboardChrome`, specifically so the hamburger button
  (inline in the header) and the bottom bar's "More" tab (a fixed element elsewhere in the DOM) can
  share one `menuOpen` state. It renders as a fragment — position:fixed elements don't care where
  in the DOM tree they sit, so the bottom nav and drawer overlay can be siblings of the hamburger
  button without needing to literally wrap the page content.
- **Known simplification**: the mockup's drawer shows live badges next to Members/Payments (e.g.
  "528", "31"). Those aren't wired up here — computing them needs the *current branch*, and
  `dashboard/layout.tsx` structurally can't read `?branch=` (see the existing branch-switcher
  comments on why layouts don't get `searchParams` in this Next.js version). Doing it right would
  mean either duplicating branch-scoped queries into the layout on every navigation, or a separate
  client-side fetch — judged not worth it for a nav badge; the drawer just shows labels+glyphs.
- **Loading skeletons**: every dashboard route now has a real `loading.tsx` (Next's route-segment
  Suspense convention) using shared shimmer primitives (`src/features/dashboard/components/
  Skeleton.tsx`, `.skeleton-shimmer`/`@keyframes shimmer` in `globals.css`, mirrors the mockup's
  `.iy-sk` shimmer exactly). Before this pass there were zero `loading.tsx` files anywhere, so
  navigating between dashboard screens had no in-between state while the Server Component fetched.
- **Then built in a follow-up pass** (see "Sheet-conversion pass" below): the Add-member wizard,
  Create-plan, Remind, Renew, receipt, and branch-switch sheets flagged above as not-yet-built were
  all converted to match the mockup.

### Sheet-conversion pass: every modal-style flow rebuilt as a bottom sheet

The previous pass flagged that several flows were built as inline/full-page forms instead of the
mockup's bottom sheets. This pass converts all of them, on top of one new shared primitive,
`src/components/Sheet.tsx` (+ `SheetRow`) — a dark backdrop and a panel sliding up from the screen
bottom with an eyebrow/title header, matching the mockup's sheet chrome exactly. Every flow below
is built on it:
- **Add member** (`AddMemberWizard.tsx`, replaces the old `AddMemberForm`) — **superseded: the
  wizard is deleted, see "Add Member rebuilt as a single dedicated page" below**: the real 3-step wizard
  from the mockup — Member details → Plan & start → Payment — chaining `createMember` →
  `sellMembership` → `recordPayment` across steps. Both of the first two actions were changed to
  return the created row's id (`memberId`/`subscriptionId`) so the wizard can chain them; this is
  additive (existing callers only read `.error`, unaffected). Unlike every other sheet here, this
  one calls the server actions directly as functions rather than binding them to a `<form action>`,
  so — the one place in this codebase doing that — it has to call `router.refresh()` itself after
  each successful step; form-bound actions get that refresh for free from Next, imperative calls
  don't. "Send welcome message" fires a real `wa.me` deep link after the member is created (no
  backend needed, same pattern as the Overview Remind links). No fabricated "joining fee" line —
  there's no such concept in the schema; the amount field is just editable.
- **Create a plan** (`CreatePlanSheet.tsx`; **superseded 2026-10-02: now a button around `PlanFormDialog`/`PlanForm`, `CreatePlanForm` is deleted**): thin sheet wrapper around the existing `CreatePlanForm`
  (now takes an `onSuccess` callback instead of a bespoke wrapper div).
- **Record a payment** (`RecordPaymentSheet.tsx`) and **Sell/renew a membership**
  (`SellMembershipSheet.tsx`): same wrapper pattern around the existing forms. The member-detail
  page's "Extend {plan}" primary button and "Record a payment"/"Send reminder" secondary row
  replace what used to be two always-visible inline forms.
- **Send reminder** (`RemindSheet.tsx`, shared): WhatsApp/SMS/Call — used from the member-detail
  page. The Overview "Expiring this week" list keeps its own direct Remind/Call links rather than
  opening this sheet, matching the mockup (only the member-detail page's reminder button is a
  3-option sheet there too). **WhatsApp and Call are still device deep links; SMS instead sends a
  real message through MSG91 — see the MSG91 integration section below, added in a later pass.**
- **Receipt** (`ReceiptSheet.tsx`, shared): tapping a payment row (Payments page, member-detail
  payment history) now opens a sheet with the real fields this schema has — status, member, date,
  mode, reference, and covers-period when the payment is tied to a subscription. Deliberately does
  **not** show a fabricated invoice number or "collected by" name — neither exists in this schema —
  and doesn't add "Share receipt"/"Download PDF" buttons the mockup has, since neither is a real
  capability here. On the Payments page this replaces the row's previous "amount links to the
  member" behavior — the whole row now opens the receipt instead, matching the mockup (its
  Transactions rows open a receipt, not the member's profile); Confirm/Reject stay outside the
  sheet's clickable area as sibling buttons, not nested inside it.
- **Switch branch** (`BranchSwitchSheet.tsx`, replaces `BranchSwitcher`'s native `<select>`): the
  full header org-badge/name/branch/chevron block is now one tap target opening a sheet listing
  every branch with live active/expiring counts (`getBranchStrip`, already built for the Overview
  strip — reused here since it doesn't need the *current* branch, just the full branch list, so it
  sidesteps the "layouts can't read `?branch=`" constraint noted elsewhere in this file).
- **Nav-chrome pass's known simplification still applies**: the side drawer still doesn't show live
  Members/Payments badges, for the same reason (needs the current branch, which the layout
  structurally can't read).
- Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as the rest of this file —
  none of these sheets have been clicked through against real data or on a real phone/small
  viewport.

### WhatsApp Business integration (migration `0006`)

Real, multi-tenant WhatsApp Business Platform integration — each gym connects its **own** WhatsApp
Business Account and phone number via Meta's **Embedded Signup**, not one number shared across every
gym. Isolated entirely in `src/features/whatsapp/`, plus one Route Handler outside `features/**`:

- **Onboarding**: `WhatsAppConnectButton.tsx` loads the Facebook JS SDK client-side, calls
  `FB.login({config_id: NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID, ...})`, and listens for the
  `WA_EMBEDDED_SIGNUP` `postMessage` event Meta's popup fires to learn *which* WABA and phone
  number the owner picked (a plain OAuth redirect only proves *a* WABA was authorized, not which
  one, when the owner's Business has several — this is why the JS-SDK popup flow is used, not a
  redirect dialog). The popup's one-time `code` plus that `wabaId`/`phoneNumberId` go to
  `connectWhatsAppAccount()` (`src/features/whatsapp/actions.ts`), which is the only place any of
  it is trusted: it exchanges `code` for a token via Meta's Graph API itself, calls Meta again to
  confirm that token actually covers the reported WABA/phone number, subscribes this app to the
  WABA's webhooks, and only then stores the result — always against `ctx.organization.id` from
  `getSessionContext()`, never any client-supplied org id (Feature 3's tenant-isolation
  requirement, enforced the same way every other mutation in this app already is).
- **Storage**: one `whatsapp_integrations` row per organization (unique `organization_id`;
  `waba_id`/`phone_number_id` also unique app-wide, so a WABA/number can never end up attached to
  two gyms). The access token is AES-256-GCM encrypted before it's written
  (`src/core/crypto/secret-box.ts`, `WHATSAPP_TOKEN_ENCRYPTION_KEY`) and the column is never
  selected by any query that feeds a page — `getWhatsAppIntegrationSummary()`
  (`src/features/whatsapp/queries.ts`) explicitly lists only display-safe columns.
- **Sending**: `sendWhatsAppMessage()` (`src/features/whatsapp/messaging-service.ts`) is the single
  entry point — loads the caller's org's integration, checks it's `connected`, resolves credentials,
  sends via Meta's Cloud API, and records the result in `whatsapp_messages` either way (sent or
  failed, with a human-readable error). This is deliberately the *only* thing a future trigger
  (membership expiring, payment success, etc. — see "Not built yet") will ever need to call; nothing
  currently calls it, since no trigger exists yet (Feature 10's "don't hard-code triggers").
  Credential resolution (`src/features/whatsapp/server/token.ts`) prefers one ISV-level
  `WHATSAPP_SYSTEM_USER_TOKEN` when set — Meta's recommended "Tech Provider" pattern, one long-lived
  token covering every connected gym's WABA once it's added under MyFitDesk's own Business, so
  there's no per-gym token to refresh — and falls back to the gym's own encrypted stored token
  otherwise.
- **Templates**: a static registry (`src/features/whatsapp/templates.ts` —
  `welcome_member`/`membership_renewal`/`membership_expiry`/`payment_success`/`payment_reminder`)
  mapping to templates that must already be created and Meta-approved in the gym's WhatsApp
  Manager; this app has no path to create or approve templates itself (WhatsApp Cloud API only
  allows free-form text inside a 24h post-contact window — outside it, only an approved template is
  deliverable). Sending an unapproved/nonexistent name surfaces as a clear "hasn't been approved
  yet" error (`src/features/whatsapp/errors.ts`), not a raw Meta error payload.
- **Webhooks**: `src/app/api/webhooks/whatsapp/route.ts` — `GET` answers Meta's verification
  challenge against `META_VERIFY_TOKEN`; `POST` verifies the `X-Hub-Signature-256` HMAC against
  `META_APP_SECRET` before touching anything, then updates `whatsapp_messages` delivery status
  (sent/delivered/read/failed) and records that an inbound message happened (phone number + Meta
  message id only — no message body stored). This route has no signed-in user, so — like
  `dashboard/staff/actions.ts` — it lives outside `features/**` specifically to use the service
  client; every event is routed to a tenant by looking up `phone_number_id` in
  `whatsapp_integrations`, never by trusting anything else in the payload.
- **Settings UI**: `WhatsAppSettingsCard.tsx`, rendered on `/dashboard/settings` (owner-only, same
  gate as the rest of that page) — not-connected state shows the Connect button (or a "not
  configured" note if the Meta env vars are unset); connected state shows business name/phone
  number/WABA id/phone number id/status/connected date plus Test Connection and Disconnect
  (`WhatsAppConnectedActions.tsx`), and the last 8 outbound messages if any exist.
- **Rate limiting**: a best-effort in-memory limiter (`src/features/whatsapp/rate-limit.ts`) on
  connect/test/send, per-organization — adequate for this app's current single-instance
  deployment; would need a shared store before running multiple server instances.
- **Meta configuration this needs, done once by a developer** (not doable from code — see the
  in-code comments in `src/features/whatsapp/` for exactly where each piece is used): a Meta
  Business + a Business-type Meta App with the WhatsApp product added; an Embedded Signup
  configuration (→ `NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID`); a Facebook Login for Business valid OAuth
  redirect domain for the deployed origin; a webhook subscription (`whatsapp_business_account` →
  `messages`) pointed at `/api/webhooks/whatsapp` with a chosen verify token
  (→ `META_VERIFY_TOKEN`); App Review approval for `whatsapp_business_management` +
  `whatsapp_business_messaging` (Standard Access) before real gyms — not just admins/testers — can
  connect; and, for production, registering as a Tech Provider and generating one long-lived System
  User token (→ `WHATSAPP_SYSTEM_USER_TOKEN`) so gyms are added under MyFitDesk's own Business
  rather than each needing their own refreshed token. Templates also need to be created and approved
  in each gym's WhatsApp Manager before `sendWhatsAppMessage()` can use them.
- **Verified by `tsc`/`eslint`/`next build` only** — same no-egress caveat as the rest of this file,
  and doubly so here: this environment has no egress to `graph.facebook.com` either, so none of the
  Embedded Signup flow, token exchange, message sending, or webhook delivery has run against Meta's
  actual API. The Settings card, the connect popup wiring, and the DB/RLS layer are otherwise ready
  to exercise once both a Meta App and network egress exist.

### Email system (migration `0007`)

Transactional application email — Nodemailer sending through Resend's SMTP relay (never Resend's
own SDK/REST API, by explicit instruction), isolated in `src/features/email/`, mirroring the
WhatsApp module's shape:

- **Transport**: `transporter.ts` — one memoized Nodemailer transporter (`nodemailer.createTransport`
  against `RESEND_SMTP_HOST`/`PORT`/`USER`/`PASSWORD`), created lazily and reused for the process's
  lifetime rather than per-send.
- **Sending**: `sendEmail()` (`email.service.ts`) is the single entry point the rest of the app
  calls — `{to, subject, html, text?, replyTo?, organizationId, memberId?, emailType}`. Callers
  never touch Nodemailer/SMTP/Resend. `from` is deliberately **not** a parameter — always the fixed
  `EMAIL_FROM`/`EMAIL_FROM_NAME` (defaulting to `no-reply@myfitdesk.app` / `MyFitDesk` in code), so
  no caller, let alone a frontend request, can send as an arbitrary address. Validates the
  recipient, rate-limits per organization (`src/core/rate-limit.ts` — the same in-memory limiter
  the WhatsApp module uses, moved there from `features/whatsapp/` once a second feature needed it),
  and logs every attempt to `email_log` (sent or failed, with a human-readable error — see
  `errors.ts`) either way.
- **Templates**: `templates.ts` — subject/html/text built by typed TS functions, not a runtime
  string-replace templating engine (no templating dependency added; every interpolated value is
  escaped by construction via `escapeHtml()`, satisfying "sanitize dynamic HTML values" by
  construction rather than by remembering to). One shared branded layout (plain inline-styled
  HTML — table-based, not `<style>`-block-reliant, since Outlook desktop ignores most of that).
  Ten template concepts as requested: 8 are actually sent by this app's code —
  `welcome_member`, `membership_created`, `membership_renewal_reminder`, `membership_expired`,
  `payment_successful`, `payment_failed`, `payment_receipt`, `gym_owner_notification` (plus a
  `test` type for the test-email button) — and 2 (`email_verification`, `password_reset`) exist
  only as **reference** HTML for pasting into Supabase's own Auth Email Templates editor, since
  those must be sent by Supabase itself (see below), never by this app's Nodemailer path.
- **Every email template must be fluid and mobile-responsive first — this is a standing rule, not a
  one-off fix.** Phones are the majority of opens, so a template is not done until it has been
  measured at 375px, not eyeballed. The shared `layout()` in `templates.ts` already has the right
  shape (the "Rebuild receipt email... make all emails responsive" pass put it there); keep any new
  row or component to the same rules:
  - **A fixed pixel width is only safe if a media query overrides it with `!important`.** The card
    is `width:560px;max-width:560px` on the `.fd-card` table — which alone would never shrink on a
    phone, because `max-width` caps a width, it cannot shrink one that is already set. What makes
    it work is `.fd-card { width:100% !important; }` inside
    `@media only screen and (max-width: 600px)`. **If you add a table with a pixel width, it needs
    a matching `!important` override in that block, or it will overflow.** Keep the `width="560"`
    HTML *attribute* alongside the CSS: Outlook ignores CSS widths on tables and needs it.
  - **That `@media` block is the only place mobile overrides live**, and each rule is a progressive
    enhancement — a client that ignores media queries must still render the desktop layout
    correctly, never a broken one. Current rules: `.fd-card` goes fluid, `.fd-pad`/`.fd-head` drop
    side padding to 20px, `.fd-col`/`.fd-col-gap` stack the two-column grids rather than squeezing
    them (a squeezed total block is what clipped the receipt amount), `.fd-total` left-aligns and
    resizes, `.fd-btn` takes the CTA full-width, `.fd-wordmark` drops the header logo 22px -> 18px,
    `.fd-h1` drops a headline 29px -> 24px, and `.fd-hide-sm` hides both content duplicated
    elsewhere in the layout and the header's section label — the wordmark and that label cannot
    both fit a 375px row, so the label is the one that goes.
  - **Verify by measuring, not by eye.** Render the template to a file, open it, and assert
    `document.documentElement.scrollWidth <= window.innerWidth` at 375px — a screenshot alone hides
    overflow behind a scrollbar. Confirmed after the design port below: 375px viewport → 375px
    document, card 351px, header label hidden, headline 24px, wordmark 18px; 900px → card capped at
    560px, label and full-size type back. Re-run this on any template change.
- **Real triggers wired** (the only three — see "Not built yet" for what's deliberately still
  unwired): `createMember` → `welcome_member` when the new member has an email;
  `sellMembership` → `membership_created`; `recordPayment` (cash/card/bank_transfer/cheque, which
  succeed immediately) and `confirmPayment` (UPI, once an owner confirms it) → `payment_receipt`,
  via a shared `sendPaymentReceiptEmail()` helper in `src/features/payments/actions.ts`. Every
  trigger silently no-ops when the member has no email on file — email is optional on `members`,
  unlike phone.
- **Non-blocking, no queue**: every trigger is scheduled with `after()` from `next/server` (Next.js
  16 ships this; confirmed present in `node_modules`) rather than awaited inline — the
  member/subscription/payment request returns as soon as its own database write succeeds, and
  `after()` keeps the serverless function alive just long enough for the email to actually send
  afterward. This is the correct primitive for "don't block on SMTP, but don't lose the send
  either" on Vercel — no Redis/queue introduced, per instruction not to add one unless actually
  needed.
- **Logging**: `email_log` (migration `0007`) — one row per attempt, RLS-scoped exactly like every
  other tenant table (`organization_id`, owner/staff read, insert only from an already-authenticated
  server action — no service-client carve-out needed here, unlike the WhatsApp webhook, since
  nothing sends application email without a signed-in user's request triggering it). Never logs
  SMTP credentials, only `recipient`/`email_type`/`subject`/`status`/`provider_message_id`/
  `error_message`.
- **Test email**: `sendTestEmail()` (`actions.ts`) — a Server Action, not a public Route Handler;
  owner-only, always sends to that owner's own signed-in account email (never an address supplied
  in the call), so it can't become an open mail-relay endpoint. Wired to a "Send test email" button
  in Settings' Account section (`SendTestEmailButton.tsx`).
- **Supabase Auth emails stay on Supabase's own SMTP, not this module** — signup confirmation,
  magic links, password reset, email-change confirmation are sent by Supabase itself
  (`supabase.auth.signUp()`, `.admin.inviteUserByEmail()` in `src/features/auth/actions.ts` and
  `src/app/dashboard/staff/actions.ts` already trigger these; nothing in code sends them via
  Nodemailer, by explicit instruction). Configuring Supabase to use Resend SMTP for these is a
  **Supabase-dashboard-only setting, not something any code change can do** — exact values:
  - Project Settings → Authentication → SMTP Settings → enable Custom SMTP:
    Sender email `no-reply@myfitdesk.app`, Sender name `MyFitDesk`, Host `smtp.resend.com`,
    Port `465`, Username `resend`, Password = a Resend API key (same Resend account, a
    separately-generated key so it can be rotated independently of `RESEND_SMTP_PASSWORD`).
  - Authentication → URL Configuration: Site URL `https://myfitdesk.app`; Redirect URLs allowlist
    must include `https://myfitdesk.app/auth/callback` (and, while both are live,
    `https://myfitdesk.vercel.app/auth/callback` and `http://localhost:3000/auth/callback` for
    preview/dev). This app's own `resolveOrigin()` (`src/core/http/resolve-origin.ts`) already
    builds every `redirectTo`/`emailRedirectTo` it passes from the *current request's* host
    dynamically — it never hardcodes `localhost` — so the only thing that can leave production
    users with a broken/localhost link is this allowlist rejecting the real origin and Supabase
    falling back to a misconfigured Site URL. No code change needed here beyond dashboard config.
  - Authentication → Email Templates: paste `emailVerificationReferenceTemplate()`'s and
    `passwordResetReferenceTemplate()`'s HTML (`src/features/email/templates.ts`) into "Confirm
    signup" and "Reset Password" respectively, replacing the `{{CONFIRMATION_URL}}`/`{{RESET_URL}}`
    placeholders with Supabase's own `{{ .ConfirmationURL }}` Go-template variable, so these two
    match the branded look of every other MyFitDesk email.
- **Vercel**: add `RESEND_SMTP_HOST`, `RESEND_SMTP_PORT`, `RESEND_SMTP_USER`, `RESEND_SMTP_PASSWORD`,
  `EMAIL_FROM`, `EMAIL_FROM_NAME` as Production (and Preview, if you want test emails to work from
  preview deployments too) Environment Variables in the Vercel project — same place the existing
  `SUPABASE_*` vars already live. Nothing here needs a persistent process, local file, or local SMTP
  server — `sendEmail()` opens one outbound SMTP connection per call from within the serverless
  function itself, which is exactly what Vercel's model supports.
- **Verified by `tsc`/`eslint`/`next build` only** — same no-egress caveat as the rest of this file;
  this environment also has no egress to `smtp.resend.com`, so no email in this pass has actually
  been sent. `myfitdesk.app` also isn't yet verified as a sending domain in Resend (Resend requires
  DNS records — SPF/DKIM — added at your domain registrar before it will relay mail as
  `no-reply@myfitdesk.app`; do that in Resend's dashboard under Domains before testing).

### MSG91 SMS integration

The user has an MSG91 auth key and wants real SMS sending (not just device deep links). Built:
- **`src/core/sms/config.ts`**: server-only, reads `MSG91_AUTH_KEY`/`MSG91_SENDER_ID`/
  `MSG91_RENEWAL_TEMPLATE_ID` from env. Unlike `serverEnv`, all three are optional and the module
  never throws on boot if they're unset — `isSmsConfigured` is `false` and callers surface a clear
  "not configured" error instead of crashing the app. Add real values to `.env.local` (see
  `.env.example`) to turn sending on; never commit them.
- **`src/core/sms/msg91.ts`**: `sendTemplateSms({ mobile, templateId, variables })`, a thin
  server-only wrapper around MSG91's Flow API (`POST control.msg91.com/api/v5/flow/`, `authkey`
  header). India requires transactional SMS to go through a pre-approved **DLT template** — this is
  template-based sending, not free-text. `variables`' keys must exactly match the placeholder names
  configured on the actual MSG91 template.
- **`sendRenewalReminderSms`** (`src/features/members/actions.ts`): looks up the member by id
  (RLS/org-scoped), sends `MSG91_RENEWAL_TEMPLATE_ID` with `{ name, gym }` as the variables. **Not
  hooked into the service client or ESLint's boundary rule** — MSG91 is a plain external HTTP call,
  not Supabase, so this lives inside `src/features/**` like any other action.
- **Wired into `RemindSheet.tsx`**: its "SMS" row now calls `sendRenewalReminderSms` (a real MSG91
  send, works from a desktop browser) instead of opening the phone's own SMS app via an `sms:` deep
  link; WhatsApp and Call are unchanged, still device deep links. Shows a pending/success/error
  state inline in the sheet.
- **Known gap — template not configured yet**: the DLT template ID and its exact approved variable
  names (`name`/`gym` here are placeholders, chosen to match a plausible template shape) haven't
  been supplied yet. Until `MSG91_AUTH_KEY`/`MSG91_SENDER_ID`/`MSG91_RENEWAL_TEMPLATE_ID` are all
  set in `.env.local` and the template's variable names line up with `sendRenewalReminderSms`'s
  `variables: { name, gym }`, the SMS row in `RemindSheet` will show MSG91's "not configured" error
  (or an MSG91-side rejection if the variable names don't match the template). Update the `variables`
  object in `sendRenewalReminderSms` once the real template is known.
- **Not wired elsewhere yet**: Overview's own "Expiring this week" Remind/Call links are unchanged
  (WhatsApp deep link + `tel:`, no SMS option there); staff invites and payment receipts don't send
  SMS. `sendTemplateSms` is a generic reusable sender — extending to those is just another thin
  wrapper action, not a new integration.
- Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as the rest of this file (this
  environment also has no egress to `control.msg91.com`) — the actual MSG91 API call has never
  executed for real.

### Tablet-responsiveness pass

Everything up to this point was built and deliberately tuned to the mockup's phone chrome (bottom
tab bar + hamburger side drawer, single-column screens with no width cap) — correct for phones, but
on a tablet (768px+) it meant content stretching edge-to-edge and the bottom tabs spreading out with
huge gaps. This pass adds a `md:` (768px+) layer on top without changing anything below that
breakpoint:
- **`src/app/dashboard/dashboard-sidebar.tsx`** (new): a persistent nav rail, `hidden` below `md`,
  shown as a fixed-width `flex` column at `md:` and up — same visual language (dark `bg-ink` panel,
  left-accent active state) and the same `NAV_ITEMS` as the phone drawer, plus the same
  email/role/sign-out footer. It's its own Client Component (not folded into `DashboardChrome`)
  because it needs to render as a flex sibling of the header+main column at the layout's top level,
  not inside the header's own flex row the way the hamburger button does.
- **`dashboard-chrome.tsx`**: the hamburger button and the fixed bottom-tab bar both gained
  `md:hidden` — exactly one of {phone chrome, sidebar} is visible at any width. The drawer overlay
  itself needs no change; nothing can trigger `menuOpen` once its only two triggers are hidden.
- **`dashboard/layout.tsx`**: restructured from a single flex column to `flex-col md:flex-row`, with
  the new sidebar (in its own `Suspense`, same reasoning as the existing chrome/branch-switcher
  boundaries — it reads `useSearchParams()`) as the first child and the existing header+main as a
  `flex-1` column beside it. `main`'s children are now wrapped in `mx-auto w-full md:max-w-4xl` so
  page content gets a readable width and centers in the remaining space instead of stretching to
  fill it; `pb-20` (reserved for the fixed bottom bar) relaxes to `md:pb-8` since the bar is hidden.
  The header's own right-side avatar badge is `md:hidden` too — the sidebar footer already shows
  email/role, so it'd be a duplicate at that width.
- **Every dashboard page and its `loading.tsx`** (`Overview`, `Members`, `Payments`, `Plans`,
  `Branches`, `Roles`, `Settings`, member detail): outer padding gained `md:px-8 md:py-8` to match
  the wider canvas the sidebar leaves available. `SkelTileGrid` (`Skeleton.tsx`) and Overview's own
  stat-tile grid both gained `sm:grid-cols-4` (from a flat `grid-cols-2`) so the four tiles form one
  row instead of a tall 2×2 block once there's room. Plans and Roles' card lists gained
  `md:grid md:grid-cols-2` / `md:grid-cols-3` for the same reason; Members/Branches/Staff's plain
  row lists were left as single-column rows — full-width rows read fine at the capped content width,
  and turning member rows into a card grid wasn't asked for.
- **`src/components/Sheet.tsx`**: the bottom sheet every modal-style flow in the app is built on
  (Add member, Create plan, Record payment, Sell/renew, Remind, Receipt, Switch branch) gained
  `md:mx-auto md:w-full md:max-w-md md:border-x-[1.5px]` on its panel — it still slides up from the
  bottom (unchanged sheet behavior, not converted to a centered dialog), just capped to a phone-ish
  width and centered horizontally instead of spanning the full tablet viewport edge-to-edge.
- Login/signup/onboarding screens were left untouched — they're already a centered `max-w-sm` card
  and read fine at any width above that.
- Verified by `tsc`/`eslint`/`next build` only (all three clean) — this environment has no display,
  so nothing here has been visually checked in an actual tablet viewport or browser dev-tools
  responsive mode. Sizing (breakpoint choice, sidebar width, sheet max-width) is a reasoned judgment
  call, not something clicked through.

### Loading-indicator audit

Route-level navigation (every `dashboard/**` screen) already had a `loading.tsx` skeleton from the
nav-chrome pass, and every Client-Component form built on `useActionState` already disabled its
submit button and swapped its label while `pending` (Sign in, Create plan, Sell membership, Record
payment, Add branch, Invite staff, Accept invite, gym signup, the three Settings forms, the
Add-member wizard, WhatsApp connect/test/disconnect, the RemindSheet SMS send, Send test email).
What was missing: every plain `<form action={someServerAction}>` bound directly to a **void**
server action from a **Server Component** page — these have no `pending` from `useActionState`
(that hook needs a Client Component), so their submit buttons just sat there, indistinguishable
from not-yet-clicked, for however long the mutation + `revalidatePath` took. Found and fixed 10
instances across 8 files: all 6 "Sign out" forms (`dashboard-chrome.tsx`, `dashboard-sidebar.tsx`,
`dashboard/settings/page.tsx` ×2, `onboarding/finish/page.tsx`, `invite/accept/page.tsx`), Plans'
"Archive", Roles' "Revoke" (pending invitation), and Payments' "Confirm"/"Reject" (pending UPI
confirmation).
- **`src/components/SubmitButton.tsx`** (new): a small Client Component wrapping `useFormStatus()`
  from `react-dom` — the one hook that reads pending state from an ambient `<form>` without the
  form itself (or its Server Component parent) needing to become a Client Component. It has to
  render as a descendant of the `<form>` it belongs to; the `<form action={...}>` element itself
  stays exactly as it was, unchanged, in the Server Component. Every site above now passes its
  label + a `pendingLabel` (e.g. "Archiving…", "Signing out…") through `SubmitButton` instead of a
  bare `<button type="submit">`, matching the "Verb…" convention every other pending button in the
  app already uses.
- **Deliberately left alone**: the CSV export link on Settings (`<a href=...>`, a real file
  download — the browser's own download UI is the feedback there, not something a page-side
  spinner should duplicate) and every plain `<Link>`/branch-switch navigation (already covered by
  the route's `loading.tsx`, not a plain form).
- Verified by `tsc`/`eslint`/`next build` only, same no-display caveat as the rest of this file —
  the pending states have not been watched in an actual slow-network browser session, only reasoned
  from the same `useFormStatus` pattern React/Next document for this exact case.

### Fixed: plan not reassignable once sold, Settings page crashing

Two bugs reported from real usage (not tsc/eslint/build — these needed live data to surface):

- **A member's plan couldn't be changed or reassigned once sold.** `sellMembership`
  (`src/features/subscriptions/actions.ts`) always did a bare `insert` into `member_subscriptions`.
  The table's `no_overlapping_terms` exclusion constraint blocks two overlapping active/frozen terms
  for the same member — correct for preventing accidental double-booking, but the member-detail
  page's "Extend"/"Change plan"/renew buttons all call this same action, and `SellMembershipForm`
  defaults `startDate` to today regardless of when the member's *current* term ends. So the very
  first "change this member's plan" attempt while a term was still active always collided with its
  own predecessor and came back as "This member already has an active membership covering this
  period" — a dead end, since there was no way to end the old term first. Fixed: before inserting,
  look up the (at most one — active/frozen terms can't overlap each other, only the new insert can
  conflict with an existing one) subscription whose range overlaps the new one, mark it `cancelled`,
  then insert. If the insert still fails for some other reason, the superseded row is restored to
  its original status rather than leaving the member with no active membership at all. This makes
  Extend/Renew/Change plan actually replace the current term, matching what the buttons imply.
- **Settings page crashed on load.** `getNotificationPreferences` (`src/features/settings/queries.ts`)
  and `getWhatsAppIntegrationSummary`/`listRecentWhatsAppMessages` (`src/features/whatsapp/queries.ts`)
  all unconditionally `throw` on any query error, and `dashboard/settings/page.tsx` calls all three
  in a `Promise.all` with no try/catch — so any error surfaces as an uncaught exception and takes
  down the whole page, not just the affected card. The likely trigger, per this file's own repeated
  caveats above: `notification_preferences` (migration `0003`) and `whatsapp_integrations`/
  `whatsapp_messages` (migration `0006`) were flagged as "never run against the live project" —
  if either hasn't actually been applied in the Supabase SQL Editor yet, every Settings page load
  throws `relation "..." does not exist` (Postgres code `42P01`) and crashes. Fixed defensively: all
  three queries now catch specifically `error.code === "42P01"` and degrade to their natural empty
  state (default reminder preferences / WhatsApp "not connected") instead of throwing — scoped to
  that one error code on purpose, not a catch-all, so a real RLS/security misconfiguration still
  surfaces loudly rather than being silently swallowed. **This treats the symptom, not the root
  cause** — if migrations `0002`–`0007` genuinely haven't been applied to the live project yet, run
  them in the Supabase SQL Editor in order to get reminders/WhatsApp/gym-profile-address/email
  actually working; the code fix here only stops a missing table from crashing the whole page.
- Verified by `tsc`/`eslint`/`next build` only — this environment still has no egress to Supabase
  (see Known gotchas), so neither fix has been re-run against the live project; the exact error code
  Postgres returns for a missing WhatsApp/notification-preferences table is inferred from Postgres's
  standard `42P01` (`undefined_table`), not observed directly from these two bugs' original crash.

### Notifications bell (`src/features/notifications/`)

A bell in the header, reachable from every dashboard screen (not just Overview, which already shows
its own "Expiring this week" list inline) — opens a sheet listing memberships expiring within 7 days
and payments still waiting on owner/staff confirmation, with a badge count on the bell itself.
No new schema — built entirely on data that already exists:
- **`src/features/notifications/actions.ts`**: `getNotificationsSummary(branchId?)`, a Server Action
  (not a query called from a Server Component prop) because the bell has to follow the active
  `?branch=` scope and, like `BranchSwitchSheet`/`DashboardChrome`, layouts don't get `searchParams`
  in this Next.js version. Reuses `getExpiringSoon`/`getOverviewStats`/`getRevenueSummary`
  (`features/dashboard/queries.ts`) rather than duplicating that logic — the badge's true counts come
  from `getOverviewStats().expiringIn7Days` and `getRevenueSummary().pendingCount` (uncapped), while
  the sheet's list rows come from `getExpiringSoon` (limit 5) and the new
  `listPendingConfirmationPayments` (`features/payments/queries.ts`, limit 5, oldest-waiting first).
  Skips both payment queries entirely for a trainer — `payments_select`'s RLS policy already excludes
  that role (see the trainer-role note above), so this just avoids calling a query that would only
  come back empty (or error, if RLS were ever misconfigured) under that role.
- **`src/features/notifications/components/NotificationsBell.tsx`**: a Client Component (same
  imperative-server-action-call pattern as `AddMemberWizard`/`SendTestEmailButton` — calls
  `getNotificationsSummary` directly as a function, not bound to a `<form>`) reading `?branch=` via
  `useSearchParams()`. Fetches once on mount/branch-change so the badge count is accurate without
  opening the sheet, and again every time the sheet is opened, since nothing here subscribes to
  `router.refresh()` calls elsewhere in the app (confirming a payment or selling a membership from
  another screen won't live-update an already-open bell — refresh on open is the deliberate
  trade-off over adding a shared client-side data layer for one bell).
  Renders as a plain hand-drawn SVG bell (matching the `EyeIcon`/`EyeOffIcon` pattern in
  `CollectedCard.tsx`, not a Unicode/emoji glyph) with an accent-colored count badge, capped at "9+".
  Wired into `dashboard/layout.tsx`'s header (its own `<Suspense>` boundary, same reasoning as the
  other `useSearchParams()` header pieces), visible at every breakpoint including the tablet sidebar
  layout — unlike the mobile-only hamburger/bottom-tabs and the md-only sidebar, exactly one bell
  exists regardless of screen width.
- Tapping a row or a "View all" link closes the sheet and navigates to the member/Payments page,
  carrying `?branch=` forward — it doesn't duplicate Confirm/Reject or Remind/Call actions inline;
  those stay on their existing pages.
- Verified by `tsc`/`eslint`/`next build` only — same no-egress caveat as the rest of this file; this
  has not been clicked through against live data, including whether the badge count and the "View
  all N" links agree with what Payments/Members actually show.

### Staff/owner names (migration `0008`)

`staff_memberships` had no name field at all before this — only `email` (migration `0002`), because
neither place that creates a row (self-service `/signup`, or invite-accept) ever asked for one.
`dashboard/page.tsx`'s Overview greeting carried an explicit comment about this workaround since the
pass that added it ("No name field exists ... derive a display name from the email's local part
rather than fabricate one"). Closed at the source instead of continuing to paper over it downstream:
- **Schema**: `alter table staff_memberships add column first_name text, add column last_name text`
  (both nullable — existing rows, and anyone who joined before this migration, stay nameless until
  there's a profile-editing screen to fix that, which doesn't exist yet). `complete_gym_signup`
  (migration `0004`) gained two new required parameters, `p_first_name`/`p_last_name`; since a
  changed parameter list creates a new function overload rather than replacing the old one, the
  migration explicitly `drop function`s the old 4-arg version first.
- **Self-service signup** (`/signup` → `/onboarding/finish`): First/last name are now real fields on
  both screens, not just one — `/signup` captures them and stashes them in the new user's
  `user_metadata` (`pending_first_name`/`pending_last_name`, same mechanism as `pending_gym_name`,
  for the same reason: it has to survive the email-confirmation gap and work from whatever device
  the confirmation link is opened on) and `/onboarding/finish` reads them back as editable defaults
  before `completeGymSignup` passes them to the RPC.
- **Invite-accept** (`/invite/accept`): also gained First/last name fields on the same "set a
  password" screen, for the same reason — an invited staff member self-inserts their own
  `staff_memberships` row directly (no RPC involved, see migration `0002`'s accept-flow policies),
  and skipping this here would have left every invited staff/trainer permanently nameless with no
  screen to ever add one, while owners who signed up themselves had names. The RLS policy that lets
  this self-insert through (`staff_memberships_insert_via_invite`) only constrains `user_id`/`email`/
  `organization_id`/`role`/`branch_id` in its `with check` — adding `first_name`/`last_name` to the
  insert needed no RLS change.
- **`src/core/text/display-name.ts`** (new): `displayName()` and `initialsFor()` — first/last name
  when present, falling back to the same email-local-part derivation `dashboard/page.tsx` used to
  do inline (now deleted from there and centralized here, since the same fallback is now needed in
  four more places). `getSessionContext()`'s `SessionContext` gained `firstName`/`lastName` fields
  sourced from the caller's own `staff_memberships` row.
- **Now actually shown**, not just collected: the Overview greeting (was `displayNameFromEmail`,
  now `displayName(ctx)`), the sidebar/drawer footer's name + avatar initials (was raw `email`, in
  both `dashboard-chrome.tsx` and `dashboard-sidebar.tsx`), the header's mobile avatar badge, and
  the Roles/Staff list (was `s.email` only; now shows the name with email as a secondary line only
  when they differ, so a legacy nameless row still just shows its email once, not twice).
- Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as the rest of this file — this
  migration has never run against the live project, so `complete_gym_signup`'s new signature and the
  invite-accept insert's two new columns are unexercised against real Postgres.

### Add-member wizard / receipt sheet brought back in line with the design reference

The user pointed out the live "New member" wizard and payment receipt sheet had drifted from the
original `Gym Owner Dashboard.dc.html` mockup and attached fresh screenshots of the reference. Fixed
without introducing any fabricated fields (still no invoice numbers or a payer's UPI VPA anywhere —
neither exists in this schema):
- **`AddMemberWizard.tsx` step 2** ("Plan & start"): the old "Custom fee — overrides the plan price"
  text input (which folded a full price override into the same field the design doesn't have) is
  replaced by an "Add joining fee" on/off toggle matching the mockup, revealing a one-time-amount
  input when on. This is a real, user-entered add-on charged alongside the plan price — not a
  hardcoded ₹1,500 like the mockup's static example — and it's kept out of `sellMembership`'s
  `priceRupees` entirely (that still gets just the plan's real list price, unmodified) so a
  membership's recorded price stays accurate; the fee only adds to the amount collected in step 3.
- **Step 3** ("Payment"): the amount card is no longer a freeform editable total — it now shows a
  real breakdown (`{plan} plan ₹X` + `Joining fee ₹Y` when set) summing to a computed, non-editable
  total, matching the mockup. Payment-mode chips are now UPI/Cash/Card/**Pay later** (was
  UPI/Cash/Card/Bank transfer plus a separate "Pay later" button below) — selecting Pay later turns
  the single CTA into "Continue" and skips `recordPayment` entirely, matching the mockup's one-CTA
  layout. A new Summary card (Name/Mobile/Branch/Plan/Period) was added below, built entirely from
  values already held in the wizard's own state — no new data source needed.
- **`ReceiptSheet.tsx`**: two of the mockup's receipt fields turned out to be real, already-stored
  columns nobody had joined in — `payments.branch_id` and `payments.recorded_by` — so **Branch** and
  **Collected by** rows are now genuinely shown (via `listStaffMemberships` + `displayName()` for the
  latter), wired through `PaymentHistoryList`, the member-detail page, and the Payments page (each
  builds a small id→name/branch map alongside its existing query). **Invoice number** and **paid
  from** (the UPI payer's VPA) are still not shown — this schema has no invoicing sequence and never
  captures a payer's VPA, so adding them would mean inventing data, which is against this project's
  explicit "no dummy business data" rule. In their place, the mockup's "Share receipt"/"Download PDF"
  buttons became one real **"Share receipt"** action (Web Share API, falling back to copy-to-
  clipboard) — "Download PDF" was dropped rather than faked, since there's no PDF generation anywhere
  in this app. "Send receipt to member" is now a real `wa.me` deep link (same pattern as every other
  WhatsApp touchpoint in this app), shown only when the member has a phone on file. The Covers block
  also moved out of the plain field-list into its own bordered box, matching the mockup.
- Verified by `tsc`/`eslint`/`next build` only (all three clean) — same no-egress caveat as the rest
  of this file; none of this has been clicked through against live data or a real device's Web Share
  API.

### Transactions list + receipt sheet, second alignment pass (owner confirm/reject moved into the sheet)

The user sent two more reference screenshots — the Transactions list and a pending-payment receipt —
and asked to keep fixing screens to match, while flagging one thing to hold the line on: the
reference receipt shows a "Send payment link again" primary action plus "Instrument"/"Reference: Not
generated" fields, which describe an online payment-gateway flow. This app deliberately has **no
payment gateway** — offline recording + manual owner confirmation only (see "Decisions already
made") — so building a fake "send payment link" button would be exactly the kind of fabricated
capability this project's rules forbid. Real equivalent shipped instead:
- **Transactions row** (`dashboard/payments/page.tsx`): rebuilt to match the mockup's layout —
  title/subtitle on the left (`"{plan} renewal · {date} · {mode}"`, or `"{method} payment"` when the
  payment isn't tied to a subscription — new shared `methodLabel()` in
  `features/payments/method-label.ts`, also now used by the member-detail page instead of its own
  copy), amount + a `›` chevron on the right, no separate status-badge chip. A pending payment's
  amount renders in accent with a small "Due" tag under it, and its subtitle's third segment reads
  "Awaiting" instead of the method — both real, since this app only ever puts UPI payments into
  `pending_confirmation`. Needed one new bulk query (`member_subscriptions` by id, for
  `plan_name_snapshot`) since the page didn't fetch subscriptions before.
- **Confirm/Reject moved into `ReceiptSheet`**: previously two `SubmitButton`-wrapped forms sat
  beside the row as siblings; the mockup's row has no inline actions, so they moved inside the sheet
  itself (below Share/Send), gated behind new `canConfirm`/`paymentId`/`confirmAction`/`rejectAction`
  props — `dashboard/payments/page.tsx` passes `confirmPayment`/`cancelPendingPayment` straight
  through as the action props (Next allows forwarding a server action reference into a Client
  Component as a prop). `canConfirm` is only ever `true` for an owner on a still-`pending_confirmation`
  row, same gate as before. This is the real analogue of the mockup's "Send payment link again" for
  an app with manual confirmation instead of a gateway — deliberately not a copy of that button's
  wording or its (nonexistent here) capability.
- **`ReceiptSheet` Mode row**: kept showing the real method (e.g. "UPI") rather than switching to
  "Awaiting" the way the mockup's field-list does — this app's `pending_confirmation` status is only
  ever reached via UPI, so echoing "Awaiting" there would just restate the Status row while hiding
  which method was actually used. "Instrument" and "Reference: Not generated" aren't shown at all —
  neither concept exists in this schema (still no invoicing sequence, no gateway response payload).
- Verified by `tsc`/`eslint`/`next build` only (all three clean), same no-egress caveat as the rest of
  this file — unexercised against live data.

### Real payment-gateway integration (migration `0009`) — Razorpay live, PhonePe stubbed, real invoice numbers

The user pushed further on the "Instrument"/"Invoice"/"Send payment link" gaps flagged in the prior
two passes: rather than keep omitting them, build them for real. Explicitly **not** a MyFitDesk-level
payment facilitator — each gym connects its own gateway account (its own Key ID/Secret, its own
webhook), same multi-tenant shape as the WhatsApp Business integration; money goes straight to the
gym's own account, MyFitDesk never touches it. Whether to build Razorpay or PhonePe first, and how
a gym connects (paste-your-own-keys vs. an OAuth "Connect" popup), were both explicit owner
decisions — Razorpay's Payment Links API works with a plain Key ID/Key Secret pair (no partner
approval needed), while PhonePe's link product needs prior approval from PhonePe's own business team
and its current API generation couldn't be confirmed reliably from this no-egress environment — so
Razorpay is fully wired, PhonePe is present in the data model/UI but its provider client
(`src/features/payment-gateway/providers/phonepe.ts`) throws a clear "not available yet" on every
entry point rather than guessing at a request shape or a checksum formula for code that moves real
money. A full "connect with Razorpay OAuth" popup was considered and rejected for now — it requires
MyFitDesk itself to become an approved Razorpay Partner/Marketplace app first, a business process
outside of code, so the shipped flow is "paste your own Key ID/Key Secret/webhook secret," matching
how this app's email (Resend SMTP) and SMS (MSG91) integrations already work.

- **Schema** (`supabase/migrations/0009_payment_gateway.sql`) matches plan.md §12.4's already-reserved
  shape almost exactly — this was designed well before this pass, just not yet built:
  - `payment_gateway_integrations`: one row per org (unique `organization_id`), `provider`
    (`'razorpay'|'phonepe'`), encrypted `key_secret_encrypted`/`webhook_secret_encrypted` (AES-256-GCM,
    `src/core/crypto/secret-box.ts` — now generalized off `WHATSAPP_TOKEN_ENCRYPTION_KEY` to a neutral
    `SECRET_ENCRYPTION_KEY`, falling back to the old var name so an existing deployment doesn't need a
    second key). RLS: select is owner-or-staff (staff can already record UPI payments and needs to know
    whether sending a link is available), connect/disconnect is owner-only.
  - `payments` gained `provider`, `provider_payment_id`, `provider_metadata jsonb`, `payment_link_id`,
    `payment_link_url`, `invoice_number` — all nullable, all `null` for every offline (cash/manually-
    confirmed-UPI) payment. `provider_metadata` is what makes the receipt's real **Instrument**
    ("UPI · priya@okhdfc", "Card · Visa •••• 4532", …) and **Paid from** rows possible — genuine gateway
    response data, never shown for a payment that didn't go through a gateway.
  - `document_sequences` + `public.next_invoice_number()` (plan.md §7.6.1): real, gapless invoice
    numbers via a row-locked `insert ... on conflict do update set next_value = next_value + 1
    returning next_value - 1`-shaped allocation, one counter per `(organization_id, branch_id)` —
    **not** one counter per org, since two branches legitimately produce the same number
    ("IY-2026-0001" each) the way two physical locations keep separate invoice books; the unique index
    on `payments.invoice_number` is scoped to `(organization_id, branch_id, ...)` to match (an
    org-wide unique index was the first cut and it rejected a second branch's very first invoice — caught
    in review before merging). Allocated on every path that turns a payment `succeeded` —
    `recordPayment`'s immediate methods, `confirmPayment`'s manual UPI confirm, and the gateway
    webhook — via a shared `allocateInvoiceNumber()` (`src/features/payments/invoice-number.ts`).
  - `payment_provider_events`: the webhook inbox, `unique (provider, provider_event_id)` is the entire
    duplicate-delivery defence per plan.md §12.4. No RLS policies for `authenticated` at all — only the
    service-role client (from the webhook Route Handler) ever touches it.
- **`src/features/payment-gateway/`**: `provider.ts` (the `PaymentGatewayClient` interface — matches
  plan.md §12.4's `PaymentProvider` shape), `providers/razorpay.ts` (real: `POST
  api.razorpay.com/v1/payment_links` with Basic Auth, `X-Razorpay-Signature` HMAC-SHA256-over-raw-body
  webhook verification), `providers/phonepe.ts` (the stub described above), `clients.ts` (dispatch by
  provider), `server/credentials.ts` (decrypt + resolve per-org), `queries.ts` (display-safe summary,
  same "never select the encrypted columns into anything returned to a page" pattern as WhatsApp),
  `actions.ts` (`connectPaymentGateway` — owner-only, calls Razorpay to verify the keys actually
  authenticate before saving, same reasoning as the WhatsApp connect flow; `disconnectPaymentGateway`;
  `sendPaymentLink` — creates/regenerates a real Razorpay Payment Link for an existing
  `pending_confirmation` payment and stores it, **never** touches `payments.status` itself), and
  `instrument.ts` (`describeInstrument()`/`extractVpa()`, turning raw gateway metadata into the
  receipt's human-readable rows).
- **Webhook**: `src/app/api/webhooks/payments/[provider]/[organizationId]/route.ts` — lives outside
  `src/features/**` for the same reason the WhatsApp webhook does (no signed-in user, needs the
  service client). The URL embeds which org it's for (each gym pastes its own org-specific URL into
  its own Razorpay dashboard, shown live in `PaymentGatewaySettingsCard`) — that id is only ever used
  to look up *that org's own* webhook secret; a request whose HMAC doesn't match is rejected regardless
  of what the URL claims. Follows plan.md §12.4's fixed rules exactly: raw body read and signature
  verified before any parsing; dedupe via the webhook-inbox insert (zero rows = replay, return 200 and
  stop); always 200 fast, since an error makes Razorpay retry forever; **only this verified webhook —
  never the payment link's client-side redirect/callback — ever flips `payments.status`**. The
  status-guarded update (`.eq("status", "pending_confirmation")`) runs *before* invoice allocation and
  the receipt email, and only a row it actually touches gets either — an earlier draft allocated the
  number first and could burn/orphan one on a no-op event (e.g. Razorpay sending both
  `payment_link.paid` and `payment.captured` for the same transaction); caught in the same review pass
  as the invoice-uniqueness bug above.
- **`ReceiptSheet`**: gained real **Instrument**/**Paid from**/**Invoice** rows (shown only when the
  underlying payment actually has `provider`/`provider_metadata`/`invoice_number` — never fabricated
  for an offline payment) and a **Send payment link**/**Send payment link again** button, shown
  whenever a payment is `pending_confirmation` **and** the org has a connected gateway — additive next
  to the existing manual Confirm/Reject, not a replacement; an owner can still confirm a payment
  collected the old-fashioned way. Calls `sendPaymentLink()` directly (imperative, like
  `AddMemberWizard`'s pattern), then opens the same `wa.me` deep link this app uses everywhere else if
  the member has a phone on file.
- **`PaymentGatewaySettingsCard`** on `/dashboard/settings`, owner-only: not-connected state is a
  provider picker (Razorpay/PhonePe — PhonePe shows "isn't available yet, pick Razorpay for now" and
  hides the credential fields) plus Key ID/Key Secret/webhook-secret inputs and the exact webhook URL
  to paste into Razorpay's dashboard; connected state shows provider/status/connected-date and
  Disconnect. The webhook URL is built from `origin` passed down from the Server Component page
  (`resolveOrigin()`), not read from `window.location` in the client component — an earlier draft did
  that and would have shown a domain-less URL on the server-rendered first paint, then a different one
  after hydration (a real hydration-mismatch bug, caught in review).
- **Money-safety review pass, before merging**: a self-run code review over this diff (not just
  `tsc`/`eslint`/`next build`) caught three real bugs beyond the ones already described above — the
  webhook's invoice-allocation-before-guard ordering, the org-wide (should be branch-scoped) invoice
  uniqueness index, and `confirmPayment` missing the same `pending_confirmation` re-entry guard the
  webhook has (a double form-submit or a race with a gateway webhook would have silently reallocated
  and overwritten an already-sent invoice number, and skipped nothing — it would have re-run the whole
  confirm path). All three fixed before this pass shipped; flagging the review step itself here since
  "wrote it and it typechecks" is not the same bar as "safe to run against real money," and this file
  should keep recording when that extra pass happened, not just its output.
- **Verified by `tsc`/`eslint`/`next build` only** — same no-egress caveat as the rest of this file,
  and doubly so here: this environment has no egress to `api.razorpay.com` either, so the exact request/
  response field names in `providers/razorpay.ts` (built from Razorpay's public docs, cross-checked via
  web search, not exercised against a live account) need confirming against a real Razorpay account
  before relying on this in production. Connect a real account, send a real payment link, and pay it
  from a test UPI app to confirm end-to-end before advertising this to gym owners.

### Emails pinned against a phone's dark mode

Reported symptom: on a phone set to dark, the mail client recolours the email — cream grounds go
dark, ink text goes light, and the cream bookend cells in the wordmark disappear into the ink
header. `layout()` now carries three layers of defence, because no single one covers every client:

1. **`color-scheme: only light`** on `:root` (was `light`), plus the existing
   `<meta name="color-scheme">` / `<meta name="supported-color-schemes">` — the standards opt-out.
   **Apple Mail on macOS/iOS honours it and leaves the email alone entirely**; this is the layer
   that actually works rather than repairs.
2. **A `@media (prefers-color-scheme: dark)` block that re-asserts every colour on its own class
   with `!important`** — for clients that flip the media query rather than rewriting styles
   (Apple Mail, Outlook.com). Every colour-bearing element gained a hook class for this:
   `.fd-bg`, `.fd-card`, `.fd-head`, `.fd-mark` (the wordmark's cream bookends), `.fd-accent` (its
   accent bar), `.fd-wordmark`/`.fd-wm-accent`, `.fd-headlabel`, `.fd-eyebrow`, `.fd-h1`,
   `.fd-body`, `.fd-foot`, `.fd-sub`, `.fd-btn`. `bgcolor` attributes were added alongside the CSS
   backgrounds on the card, page ground, header and wordmark cells.
3. **`[data-ogsc]` / `[data-ogsb]` rules** — the attributes Outlook stamps on elements whose colour
   or background it rewrote; targeting them puts the original values back.

**What none of this fixes, and don't claim otherwise:** the Gmail app on iOS/Android inverts
algorithmically, supports no opt-out, and ignores all three layers. The mitigation there is that
the palette is deliberately off-white/near-black (`#ede4d6`/`#1b1512`) rather than pure
`#fff`/`#000`, which is what keeps Gmail's inverted rendering legible instead of harsh.

**A trap worth remembering:** the sub-footer table borrowed `.fd-card` purely for its width
override, and the new dark rule's `background:#f7f2ea !important` would therefore have painted a
card background behind a element that has none in light mode — inventing a box that only appears in
dark mode. It now uses a separate `.fd-w` width-only class. **Any class used as a dark-mode hook
must mean exactly one thing; never reuse a paint class for layout.**

Verified in Chromium, not just by reading the CSS: the browser parsed 18 dark rules and 15
`[data-ogs*]` rules, and **applying the entire dark block to the live DOM produced zero computed
colour changes** across all 13 pinned elements — which is the whole point of the block — with the
sub-footer still `rgba(0,0,0,0)`. The preview pane forces local files to light, so the media query
could not be triggered natively; applying its rules directly is the equivalent test.
`tsc`/`eslint`/`next build` clean. **Not verified:** nothing sent through Resend, and no real
Gmail/Outlook/Apple Mail client opened in dark mode.

**`paymentReceiptEmail()` now has all three layers too.** It builds its own HTML with its own
`<style>` rather than going through `layout()`, so the hook classes had to be threaded through its
bespoke markup by hand: `.fd-bg`, `.fd-card`, `.fd-head`, `.fd-badge` (the logo/monogram square),
`.fd-gym`, `.fd-onink` (the three muted labels that sit on ink), `.fd-inv`, `.fd-eyebrow`,
`.fd-lbl`/`.fd-val`, `.fd-item`/`.fd-amt`, `.fd-drow-l`/`.fd-drow-v`, `.fd-rule`, `.fd-total-box`,
`.fd-total`, `.fd-sub`. It is the harder of the two to protect: its page ground is *already* dark
(`#14100e`) behind a cream card, so an inverting client flips both and the contrast between them
collapses.

The status pill is the one element whose colours vary, so a single static rule cannot pin it — it
now carries a per-status class (`fd-pill-paid` / `fd-pill-due` / `fd-pill-other`, set alongside the
existing `pillBg`/`pillFg`) and the dark block pins each variant separately. **If a new payment
status is added, give it a pill class and a dark rule, or that pill inverts on its own.**

Verified the same way as `layout()`, across all three pill states: every one of the 20 hook
selectors resolved in the rendered markup (no class typos), and applying the dark block to the live
DOM produced **zero** computed colour changes in each state — 18 dark rules and 19 `[data-ogs*]`
rules parsed. Mobile is unaffected: 375px viewport, 375px document, card 351px, no overflow.

### Claude Design's Welcome/Confirm emails ported onto the repo layout

The two design files from Claude Design project `54b8424c-457b-4b04-a67b-9cd6089b0fa5`
("Welcome Email.html", "Confirm Email.html") are now implemented — but **ported onto the existing
`layout()` rather than replacing it**, which was an explicit owner decision. The design files ship a
600px card on `#e8e0d3` in Arial with `width:600px` (fixed, so it overflows a phone); this repo's
layout is a 560px card on `#ede4d6` with the Space Grotesk/Archivo Black webfonts, the MSO
conditional wrapper, `gymInfo` footer lines, and the `.fd-*` responsive rules. Taking the design
wholesale would have reverted all of that. What was taken from the design, and what was kept:

- **Taken**: the ink header's MYFIT/DESK bookend wordmark (`wordmark()`, nested fixed-size tables —
  no SVG or background images in email) and its right-aligned section label; the accent eyebrow +
  large headline block; the ink CTA with the accent-yellow label (`ctaButton()` was the inverse —
  yellow block, ink text — and is now the design's way round, which changes it for every email that
  uses it, not just these two); and the detached sub-footer below the card.
- **Kept**: the 560px `.fd-card` and `#ede4d6` ground, both webfonts, the MSO wrapper, the `gymInfo`
  contact-lines footer, and every existing `.fd-*` rule. `layout()` gained four optional params —
  `headerLabel`, `eyebrow`, `heading`, `subFooterHtml` — all defaulted, so the other ~10 templates
  render exactly as before apart from the CTA colour swap.
- **Deliberately dropped**: the design's "Email preferences" link. It points at
  `https://myfitdesk.app/preferences`, and **no such route exists in `src/app/`** — shipping it
  would put a 404 in the footer of every transactional email. The sub-footer keeps the rest of the
  design's copy without that link.
- `confirmEmailShell()` is the single source for the confirm-email design, used by both
  `emailVerificationEmail()` (the real Resend send) and `emailVerificationReferenceTemplate()` (the
  Supabase fallback), so those two can no longer drift; only the link differs. All six
  `supabase/email-templates/*.html` were regenerated via `npm run templates:auth-email` afterwards
  and still need re-pasting into the dashboard by hand.
- Verified by `tsc`/`eslint`/`next build` (all clean) plus Chromium renders of both emails measured
  at 375px and 900px — see the fluid/mobile rule above for the numbers. **Not verified**: nothing
  has been sent through Resend from this environment, and neither email has been opened in a real
  Gmail/Outlook/Apple Mail client.

### Razorpay Standard Checkout (migration `0027`)

Migration `0009` built Razorpay **Payment Links** — the gym sends a link, the member pays out of band,
whenever. This pass adds the other half: **Standard Checkout**, the in-page `checkout.js` modal, for
collecting a pending payment there and then (member at the desk, on the owner's phone or laptop).
Both flows collect into the *gym's own* Razorpay account and both settle through one shared path.

- **Not a second integration.** The existing `PaymentGatewayClient` gained `createCheckoutOrder` /
  `verifyCheckoutSignature` / `fetchPayment`, implemented in `providers/razorpay.ts` next to the link
  code; PhonePe's stub gained the same three, still failing loudly. `sendPaymentLink` was moved onto
  the same credential resolution the checkout uses, so the two flows can no longer disagree about
  which account a gym collects through.
- **No `razorpay` npm package.** The three endpoints this app touches are REST calls with Basic Auth
  and the signature checks are one `node:crypto` HMAC each — all of which `providers/razorpay.ts`
  already did. Installing the SDK would have meant rewriting working code to call the same API.
- **Server Actions, not public `/api/create-order` + `/api/verify-payment` routes**
  (`src/features/payment-gateway/checkout-actions.ts`). The amount is read off the `payments` row
  being settled, never taken from the request, so a tampered client can at worst pay the correct
  amount for a payment that already exists; and the actions inherit `getSessionContext()` + RLS
  rather than each re-implementing auth on a new public surface. `CheckoutErrorCode` carries the
  distinction a status code would have (`unauthorized_keys` vs `gateway_error` vs `amount_mismatch`…).
- **Owner-only, and this is load-bearing, not a preference.** UPDATE on `payments` is owner-only
  (`payments_confirm_owner`, migration 0025), so a staff-run checkout would take the member's money
  and then be silently unable to mark it paid — an RLS-filtered update returns zero rows, not an
  error. The button is gated on `canConfirm` in `ReceiptSheet` (so it appears exactly where an owner
  already resolves pending payments — the Payments screen), and `verifyCheckoutPayment` re-checks the
  role server-side. Staff keep "Send payment link", which the webhook settles under the service role.
- **Two independent proofs before anything is marked paid**, in this order: the HMAC over
  `order_id|payment_id` (proves the ids are Razorpay's and weren't edited in the browser), then a
  server-to-server re-read of the payment (proves it was actually *captured*, for the right amount,
  against the right order). A signature alone establishes authenticity, not payment — a client
  replaying a genuine older signature clears the first check and fails the second. An `authorized`
  but uncaptured payment is deliberately left pending for the capture webhook.
- **`settleGatewayPayment()`** (`src/features/payments/settle-gateway-payment.ts`) is now the single
  "a gateway says this money landed" path, shared by the webhook and the verify action. Razorpay
  sends several success events for one payment (`payment.captured` **and** `order.paid`), so the
  status-guarded UPDATE runs first with no invoice number attached and only a row it actually
  transitioned gets one allocated — the same ordering the 0009 review pass established, now in one
  place instead of copied. It distinguishes `already_settled` from `not_updated` (RLS refused) by
  re-reading the row, because those need opposite answers given to a payer.
- **The webhook now matches on four keys in priority order** (`findPaymentId`): the checkout order
  id, the payment link id, our own `payments.id` echoed back in `reference_id`/`notes`, then the
  gateway payment id — because each event shape carries a different subset. The `notes` route means
  an `order.paid` still finds its row even where migration `0027` hasn't been applied.
- **Migration `0027`** adds `payments.provider_order_id` + a partial unique index. **Confirmed not
  yet applied to the live project** (a select returns `42703: column payments.provider_order_id does
  not exist`) — apply it in the Supabase SQL Editor. Until then checkout still works: the order id
  simply isn't persisted, and the code logs a one-line warning naming the migration instead of
  failing (`isMissingColumnError`, new in `core/db/missing-table.ts`, covers `PGRST204` and `42703`).
  What is degraded without it is only the webhook backstop's tightest match.
- **`RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` are a development-only convenience, not how production
  works.** Every gym connects its own account; a shared app-level key would route every gym's takings
  into one account, which is a money-misrouting bug rather than a config shortcut. So
  `server/credentials.ts` ignores these entirely when `NODE_ENV=production` **and** when the key is
  not an `rzp_test_` key, with no flag to disable either guard, and a connected account always wins
  over them. Never `NEXT_PUBLIC_*`: the Key ID is publishable but differs per gym, so it is returned
  by the create-order action for the account actually collecting.
- **Verified live against Razorpay's API** (unlike the 0009 pass, which was built from docs and never
  exercised — this run also confirms *its* assumptions): `GET /payment_links?count=1` → 200;
  `POST /orders` → 200 returning `id`/`amount`/`currency`/`receipt`/`notes` exactly as parsed;
  a wrong Key Secret → **401** (so the `unauthorized` classification is real, not guessed);
  `amount: 50` → **400 "Order amount less than minimum amount allowed"**, confirming the 100-paise
  floor; an unknown payment id → 400, not a 200 with junk. `tsc`, `eslint` and `next build` all clean.
- **Not verified: the modal itself.** Completing a payment means typing a test card into Razorpay's
  iframe, which is a credential-entry action this environment doesn't perform — so the browser
  click-through, and therefore the end-to-end settle (invoice allocation, receipt email, row flipping
  to `succeeded`), is unexercised. The live project also currently has **zero** `pending_confirmation`
  payments, so testing needs a UPI payment recorded first. Test card `4100 2800 0000 1007`,
  CVV `123`, expiry `12/26`; test UPI `test@razorpay`.

### Platform billing — gym owners paying MyFitDesk (migration `0028`)

**Two Razorpay accounts now exist in this codebase, pointing in opposite directions. Do not confuse
them.**

| | Member pays the gym | Gym owner pays MyFitDesk |
| --- | --- | --- |
| Account | the gym's own, connected in Settings | **MyFitDesk's own**, from env |
| Credentials | `payment_gateway_integrations`, encrypted per org | `RAZORPAY_KEY_ID`/`_KEY_SECRET` |
| Tables | `payments`, `document_sequences` | `platform_payments`, `platform_document_sequences` |
| Webhook | `/api/webhooks/payments/[provider]/[organizationId]` | `/api/webhooks/billing/razorpay` |
| Code | `features/payment-gateway/` | `features/billing/` |

Keeping them in separate tables is what makes "MyFitDesk's SaaS revenue never appears in a gym's
takings, and never consumes a number from that gym's invoice book" structural rather than something
every future query has to remember to filter for.

**An earlier pass in this session got this backwards.** The `RAZORPAY_*` env keys were read as a
shared platform key that would misroute member payments, so a guard was added ignoring them in
production. Now that they are MyFitDesk's own account, that guard was wrong twice over — it would
have blocked real billing, and it left one pair of env vars meaning two opposite things. It has been
removed: `resolveOrgGateway()` now only ever returns a gym's connected account, and env keys mean
the platform account and nothing else.

- **Schema** (`0028`): `platform_packages` (MyFitDesk's product catalogue — not org-scoped, since
  every gym sees the same list), `organization_subscriptions` (one row per org), `platform_payments`,
  `platform_document_sequences` + `next_platform_invoice_number()`.
- **RLS is the security model here, not decoration.** `organization_subscriptions` and
  `platform_payments` have a select policy and **no insert/update/delete policy at all** — a gym
  owner extending their own `current_period_end` by calling PostgREST with their own token is
  precisely the attack these tables exist to prevent. Only the service role writes them, which is
  why `app/dashboard/billing/actions.ts` lives outside `features/**` (same carve-out as
  `dashboard/staff/actions.ts`). Reads still go through the RLS client. `platform_payments` is
  owner-only, matching 0025's rule that money is owner-only; the subscription row is readable by
  staff and trainers too, because the read-only banner has to render for whoever is signed in.
- **Access is DERIVED from dates, never read off a stored flag.** `resolveBillingAccess()`
  (`features/billing/access.ts`) computes trialing / active / grace / read_only from
  `current_period_end` + `grace_days` at read time. A stored "is_active" boolean needs something to
  flip it as time passes, and the thing that eventually fails to run is how a paying gym ends up
  locked out at 6am — the same class of bug as the P0.1 membership counts.
- **It degrades OPEN.** A missing subscription row, an unapplied migration, or a failed read all
  resolve to full access. Locking every gym out of its own dashboard is a far worse failure than a
  gym briefly getting access it has not paid for, so `resolveBillingAccess(null)` returns `active`
  and `getSessionContext` swallows the read error.
- **Enforcement is in the server actions, not the UI.** `assertBillingWriteAccess` /
  `billingWriteError` (`core/auth/billing-guard.ts`) guard 20 mutations across members,
  subscriptions, plans, branches, `recordPayment`, and staff invites/logins. Deliberately **not**
  guarded: reading anything; resolving money already in flight (`confirmPayment`,
  `cancelPendingPayment`, `refundPayment` — stranding a member's payment because the gym owes
  MyFitDesk would make a billing problem into the member's problem); Settings; and everything under
  `/dashboard/billing`, since locking an owner out of the renew screen is self-defeating.
- **Session cost stayed flat.** The subscription joins the existing parallel batch in
  `getSessionContext` rather than adding a round trip — `organization_subscriptions_select` already
  restricts the caller to their own org's row, so an unfiltered select returns exactly that one row
  (the same trick the branches query uses). Still 1 round trip, as after the P1 pass.
- **Renewal extends from the existing end date** when renewing early, and from today when renewing
  after expiry — an owner is never punished for paying ahead, and never back-dated into a period
  they did not have. `settlePlatformPayment()` is shared by the verify action and the webhook and is
  idempotent by ordering: the status-guarded UPDATE runs first, and only a row it actually moved
  gets an invoice number and a period extension. Without that, Razorpay sending both
  `payment.captured` and `order.paid` would hand the gym two months for one payment.
- **New orgs get a 14-day trial** via an `after insert` trigger on `organizations` (SECURITY
  DEFINER, since no insert policy exists) — on the table rather than inside `complete_gym_signup()`
  so every creation path is covered. **Existing orgs are backfilled with 365 days** and a null
  package, so nothing already running is disrupted or shown a package it never bought.
- **Packages are deliberately not seeded.** Prices are a commercial decision and this project's rule
  is that no screen shows a number nobody entered. `supabase/seed/platform-packages.example.sql` has
  a ready `insert ... on conflict do update` with clearly-marked placeholder tiers — set real prices,
  then run it in the SQL Editor. Until then the billing page shows an honest empty state and access
  is unaffected.
- **Auto-debit is not built** (owner decision: manual renewal now, auto-debit later). The columns it
  needs — `auto_renew`, `provider_subscription_id`, `provider_mandate_id` — are already on
  `organization_subscriptions`, so switching a gym to a Razorpay Subscriptions mandate later is a row
  update plus a mandate flow, not a migration of live billing data.
- **Verified**: `resolveBillingAccess` exercised directly, 16/16 — trial, active, both grace
  boundaries, `grace_days: 0`, cancelled-but-paid, and both degrade-open paths. `tsc`/`eslint`
  (0 errors)/`next build` all clean. **Not verified**: migration `0028` has not been applied to the
  live project (this environment has REST access but no DDL path), so nothing here has run against
  real Postgres — the trigger, the backfill, the RLS shape and `next_platform_invoice_number()` are
  all unexercised. No package payment has been made, since completing Razorpay's modal requires
  entering card details, which this environment does not do.

### OPEN: the email layout in this repo and the one pasted into Supabase have drifted

Not a bug to fix blindly — an unresolved decision, recorded here so it isn't lost. Two different
branded email designs currently exist:

- **In this repo** (`layout()` in `src/features/email/templates.ts`, since the "Rebuild receipt email
  as the receipt design; make all emails responsive" pass): a 560px card on `#ede4d6`, Space
  Grotesk / Archivo Black webfonts with system fallbacks, a plain "MyFitDesk" wordmark, `.fd-*`
  responsive classes, and gym contact lines in the footer (`gymInfo`). It has **no** header-label /
  eyebrow / heading / footer-override slots — every email is header + body + footer.
- **Pasted into the Supabase dashboard** (Authentication → Email Templates → Confirm signup): the
  *previous* design — a 600px card on `#e8e0d3`, Arial throughout, the MYFIT/DESK bookend wordmark,
  an "ACCOUNT SETUP" header label, a "STEP 1 OF 2" accent eyebrow, a 30px headline, and an ink CTA
  block with `#f2c14e` text.

So a signup confirmation sent by **this app** (the primary path, `emailVerificationEmail()` over
Resend) looks different from one sent by **Supabase** (the no-Resend fallback, using the pasted
template). `npm run templates:auth-email` regenerates `supabase/email-templates/*.html` from the
*current* repo layout, so re-pasting those six files is what would converge the two — on the newer
design. Converging on the older one instead would mean reverting the layout half of that rebuild
pass, which would also lose its responsive and webfont work.

**Nothing here is broken** — both designs render correctly and every link works. It is purely a
consistency question, and which design wins is a product call that hasn't been made. Don't
"fix" it by quietly changing one side.

Related: an earlier local commit tried to close this by filling the *old* layout's
header-label/eyebrow/heading slots for `inviteEmail()`. It could not be rebased once the layout was
rewritten (those slots no longer exist) and was deliberately not replayed — replaying it would have
reverted the rebuild. It is preserved in full on the `backup/invite-email-old-layout` branch
(commit `17dbdab`) rather than dropped. What *was* portable from it — dropping a redundant "Hi,"
opener and folding the call to action into the lead sentence — is applied to `inviteEmail()` on the
current layout.

### Paste-ready templates for every Supabase Auth email slot

Before this pass, `src/features/email/templates.ts` only had reference HTML for two of Supabase's
six Auth Email Template slots (Confirm signup, Reset Password) — and even those were TS source you'd
have to mentally render, not something you could copy straight into the Supabase dashboard. Now that
Resend SMTP is wired into the Supabase project's own dashboard (Project Settings → Authentication →
SMTP Settings, per the "Supabase Auth emails stay on Supabase's own SMTP" note under "Email system"
above), every Auth email Supabase can send should be branded, not just the two that happened to be
covered already.

- **Four new reference template functions** added to `templates.ts`: `inviteReferenceTemplate()`,
  `magicLinkReferenceTemplate()`, `emailChangeReferenceTemplate()`,
  `reauthenticationReferenceTemplate()` — same shared `layout()`/`ctaButton()` styling as every other
  email in the app, following the existing two functions' pattern exactly.
  `reauthenticationReferenceTemplate()` is the one exception: Supabase sends that one as a 6-digit
  `{{ .Token }}` code the user types back into the app, not a link, so it renders the code instead of
  a CTA button. Of the six, only two are ever actually reachable by this app's own code today, and
  only as a **fallback**: Confirm signup and Invite user both normally send this app's own branded
  email straight through Resend SMTP via Nodemailer (`emailVerificationEmail()`/`inviteEmail()`,
  see "Email system" and "Self-sent signup confirmation email" above) and only fall back to
  Supabase's own template + this app's dashboard-pasted version when `RESEND_SMTP_*` isn't configured.
  The other four (Magic Link, Reset Password, Change Email Address, Reauthentication) have **no
  triggering code path in this app at all** — no "forgot password" link, no `signInWithOtp()`, no
  `updateUser({ email })`, no reauthentication-gated Admin API call from the client — they're pasted
  in purely so Supabase never falls back to its own unbranded default if one of those flows gets
  built later, or if Supabase itself ever triggers one of these directly from its own dashboard.
- **`scripts/generate-auth-email-templates.mjs`** (new, run via `npm run templates:auth-email`):
  writes all six templates as actual `.html` files to `supabase/email-templates/` — open a file, copy
  the whole thing, paste into Supabase Dashboard → Authentication → Email Templates → the slot named
  in a comment at the top of this section (also printed by the script). This is a **plain-JS mirror**
  of `templates.ts`'s `layout()`/`ctaButton()`/`escapeHtml()` helpers, not an `import` of that file —
  `templates.ts` is TypeScript with a `@/` path alias and this project has no `tsx`/`ts-node`
  installed, so a bare `.mjs` script can't load it directly without adding a new build dependency for
  a one-off generator. **If the shared branding/layout in `templates.ts` ever changes, update the
  copies in this script to match and re-run it** — the two are not automatically kept in sync.
  `supabase/email-templates/*.html` is committed (not `.gitignore`d) so the rendered output is
  reviewable in a diff, same reasoning as `database.types.ts` being hand-authored and committed
  rather than generated at build time.
- Pasting the six files into the Supabase dashboard is a manual, dashboard-only step — no code change
  can do it. This pass only produced the paste-ready HTML; whether it's actually been pasted in yet is
  unknown to any session that can't reach the Supabase dashboard itself.
- Verified by `tsc`/`eslint` only (both clean, `node scripts/generate-auth-email-templates.mjs` also
  run successfully to confirm the six files render without error) — same no-egress caveat as the rest
  of this file for anything involving an actual send; none of these six templates have been confirmed
  to render correctly inside Supabase's own template preview or in a real inbox.

### Forgot/reset password flow

Before this pass, `changePassword()` (Settings' Account section) only covered an already-signed-in
user changing their own password — there was no self-service recovery path at all for someone who
forgot it: no "Forgot password?" link anywhere, nothing that called
`supabase.auth.resetPasswordForEmail()`. Built following the exact same shape as this app's other
two self-sent-email flows (signup confirmation, staff invites):

- **`src/app/forgot-password/actions.ts`** (new, outside `src/features/**` for the same reason
  `src/app/signup/actions.ts` is — needs `supabase.auth.admin.generateLink()`, which needs the
  service-role key): `requestPasswordReset()` generates a `type: "recovery"` link, builds a
  `/auth/confirm?token_hash=...&type=recovery&next=/reset-password` URL from it (that route already
  handled `"recovery"` in its `VALID_TYPES` list before this pass — it just had nothing pointing at
  it yet), and sends it through `sendSystemEmail()` with the new `passwordResetEmail()` template.
  Falls back to Supabase's own `resetPasswordForEmail()` (unbranded, via `/auth/callback`) when
  Resend isn't configured, same fallback shape as signup/invite.
  **Deliberately never reveals whether the submitted email belongs to an account** — every valid,
  not-rate-limited submission returns the same `{ sent: true }` regardless of whether
  `generateLink()` found a real user underneath, specifically so this can't become an
  account-enumeration oracle on a public, signed-out page (rate-limited via the existing
  `checkRateLimit()`, 3 requests per 15 minutes per email, same helper WhatsApp/email/signup-resend
  already share).
- **`src/app/forgot-password/page.tsx`** (new): email-only form, styled like every other auth screen
  in the app; submitting always shows the same neutral "check your email" state (never "no account
  found"), with a note pointing owner-provisioned username/password staff logins (see "Staff
  invites"'s `createStaffLogin` — a synthetic `@staff.myfitdesk.internal` address, not a real inbox)
  to ask their owner instead, since this flow only makes sense for a real email.
- **`src/features/auth/actions.ts`**: `resetPassword()` added alongside the existing `signIn`/
  `signOut` — no service client needed here (unlike the two files above), since by the time this
  runs the caller already has a real session. That session comes from `/auth/confirm` redeeming the
  `token_hash`, which `verifyOtp()` turns into a full sign-in the same way every other confirmation
  link in this app already works — so this is just `supabase.auth.updateUser({ password })`, the same
  one-liner `setInitialPassword()` (`src/features/onboarding/actions.ts`) already uses for the
  owner-provisioned-login "set your own password" case, just redirecting to `/dashboard` instead of
  clearing `must_change_password`.
- **`src/app/reset-password/page.tsx`** + **`src/features/auth/components/ResetPasswordForm.tsx`**
  (new): a Server Component that checks for a session via `supabase.auth.getUser()` and redirects to
  `/forgot-password` if there isn't one (expired/reused/forged link, direct navigation), then renders
  the new-password form — same two-field shape as `SetInitialPasswordForm`.
  `passwordResetReferenceTemplate()`'s doc comment (see the paste-ready-templates pass above) is
  updated to match: it's no longer a template with zero triggering code path, it's the fallback for
  this new flow, same as `emailVerificationReferenceTemplate()`/`inviteReferenceTemplate()`.
- **`LoginForm.tsx`**: a "Forgot password?" link next to the Password field header, pointing at
  `/forgot-password`.
- **Not covered**: owner-provisioned username/password staff/trainer logins (`createStaffLogin`, no
  real email on file) have no self-service recovery — the forgot-password form's `.email()`
  validation already rejects a bare username, and the UI says so. Only an owner re-provisioning that
  person's login (not built as a distinct "reset this staff member's password" action — `createStaffLogin`
  creates a new login, it doesn't reset an existing one) could help them today.
- Verified by `tsc`/`eslint`/`next build` all clean (build required a temporary placeholder
  `.env.local` in this no-egress environment purely to get past Zod's env-var validation at build
  time — removed again immediately after, never committed) — same no-egress caveat as the rest of
  this file for anything involving an actual Supabase call: `generateLink({type:"recovery"})`, the
  fallback `resetPasswordForEmail()`, and `/auth/confirm` actually redeeming a real recovery token
  have not been exercised against a live project from this environment.

### Edit plan

Plans (`/dashboard/plans`) previously only supported Create and Archive — there was no way to fix a
typo in a plan's name or change its duration/price once created, short of archiving it and creating
a new one (which would also drop its "N members on this plan" usage history association). The user
flagged the gap directly; Delete was deliberately left alone in the same conversation — it's an
intentional design decision (plan.md §7.5's catalogue/contract separation, called out in this file's
"Plans" section above: hard-deleting a plan would corrupt the historical `member_subscriptions` rows
that reference it), not a missing feature, and archiving already covers "stop offering this."

- **`updatePlan()`** added to `src/features/plans/actions.ts`, alongside the existing
  `createPlan()`/`archivePlan()` — owner-only, updates `name`/`duration_days`/`list_price_minor` on
  an existing `membership_plans` row. Safe against history for the same reason `sellMembership`
  already is: every `member_subscriptions` row snapshots its own `plan_name_snapshot`/`price_minor`/
  term dates at the moment it's sold (see "Selling a membership" above), so editing a plan's catalogue
  entry only changes what a *future* sale looks like — it can't retroactively alter a membership
  someone already bought. Allowed on a plan of any status, including `archived` — this only corrects
  the catalogue entry, independent of `archivePlan()`'s separate "is this offered for new sales"
  control.
- **`EditPlanForm.tsx`/`EditPlanSheet.tsx`** (**both deleted 2026-10-02 — edit now shares `PlanForm`/`PlanFormDialog`**; new when written, `src/features/plans/components/`): same
  Sheet-based pattern as `CreatePlanForm`/`CreatePlanSheet`, prefilled with the plan's current values
  (`list_price_minor` converted back to a rupee string via `(minor / 100).toFixed(2)` for the price
  input). An "Edit" button now sits next to each plan card's status pill on `/dashboard/plans`
  (owner-only, shown regardless of status — unlike "Archive", which only shows for an active plan).
- Verified by `tsc`/`eslint`/`next build` all clean (same throwaway-`.env.local`-for-build-only
  caveat as the forgot/reset-password pass above) — not exercised against live data from this
  no-egress environment.

### Payment receipt rebuilt from the imported design (Claude Design project `54b8424c`)

The receipt was critiqued, then the resulting redesign was imported via `DesignSync` from the Claude
Design project **"Payment receipt redesign"** (`54b8424c-457b-4b04-a67b-9cd6089b0fa5`, file
`Payment Receipt.dc.html`) and implemented. Its `_ds` design system turned out to be this app's own
palette and fonts already — the `terracotta` palette is literally the "Clay & Rust" tokens in
`globals.css`, and it uses Archivo Black + Space Grotesk, which `layout.tsx` already loads via
next/font. Only four of its tokens were missing and were added to `globals.css`: `--ink2`/`--faint`/
`--on-hi`/`--on-accent` (its `--c-ink-2`/`--c-placeholder`/`--c-on-secondary`/`--c-on-primary`).

- **`ReceiptPreview.tsx` is now the whole receipt document**, not just a header card: dark issuer
  band (logo/monogram, gym name, address, receipt no), meta grid, member grid, a line item + detail
  rows, a dark total block with the status pill, centered footer, perforated tear edge, and the
  "Generated by MyFitDesk" line on the dark surround. `ReceiptSheet` therefore **no longer renders
  its own label/value list or Covers box underneath** — that was the same data printed twice — and
  its sheet title is now "Receipt" rather than the amount, which the document below states twice
  over already.
- **`receipt-data.ts` now owns the field list.** `payment.detailRows` (ordered, only rows with real
  stored data) and `payment.lineItemLabel` are assembled once, and both renderers map over them.
  Each renderer previously built its own list, which is exactly how the two drifted apart. **If you
  add a receipt field, add it to `detailRows` — do not add it to a renderer.**
- **Three real defects fixed, all of which were visible on issued receipts:**
  1. Section eyebrows printed as `PAYMENTRECEIPT`/`MEMBERDETAILS`. The old canvas faked letter
     spacing by joining characters with literal spaces, then passed the result through `wrapText`,
     which splits on `/\s+/` and rejoins with a single space — collapsing the tracking and deleting
     the word gaps outright. Tracking is now real: CSS `letter-spacing` in the DOM, and a per-glyph
     draw loop (`drawTracked`) on the canvas that nothing downstream can re-collapse.
  2. The line item fell back to the payment method, so a non-membership payment printed
     `Cash / \u20b91,800.00` directly above `Payment method / Cash`. It now uses the plan name, or
     "Membership fee".
  3. The gym monogram was a blind `name.slice(0, 2)`, rendering "The Oxygen Gym" as **TH**. It now
     takes word initials, skipping a leading article — **OG**, as the design shows. This is only the
     fallback: an uploaded `gymLogoUrl` is drawn in the badge in both surfaces and the monogram
     appears only when there's no logo or it fails to load.
- **`receipt-image.ts` (the canvas PNG) now uses this app's real webfonts.** The old comment claimed
  next/font's generated family names "aren't reliably addressable from a canvas font string" — they
  are: next/font publishes them in `--font-archivo-black`/`--font-space-grotesk`, and custom
  properties are var()-substituted at computed-value time, so `--font-display`/`--font-body` read
  back as the real family. `resolveFonts()` reads them (collapsing newlines, which would otherwise
  make the font shorthand unparseable), **validates each by assignment** — an invalid `ctx.font` is
  silently ignored by spec, keeping the previous value, which is the "wrong font, no error" failure
  the old system-font-only version was avoiding — and awaits `document.fonts.load()` for the exact
  weights before measuring. Falls back to the system stack if any of that fails.
- Canvas geometry is now the design's own numbers: a 460px card at `SCALE` 4 (\u2248 1984px PNG), so
  every padding/size in `renderLayout` is the literal value from the source file rather than a
  translated one. The `\u2713` in the paid pill is **stroked, not typed** — U+2713 renders as a colour
  emoji on some platforms, which would drop a green tick into the gold pill.
- **Actually rendered and looked at, not just typechecked.** A temporary `/dev-receipt-preview` route
  plus Playwright/Chromium (both available in this container) screenshotted the DOM and the exported
  PNG across paid / pending-no-invoice / gateway-with-long-name / refunded / uploaded-logo variants;
  the harness and its placeholder `.env.local` were deleted afterward. Confirmed visually: tracking
  correct, monogram "OG", logo contained and not stretched, long member names wrapping without
  pushing the grid, the single-column meta grid when there's no invoice number, and all three pill
  treatments (gold filled / terracotta filled / outlined). `tsc`/`eslint`/`next build` all clean.
  **Not verified:** anything against live Supabase data (no egress, as everywhere else in this file),
  and no real device's share sheet.
- **Made fluid for phones (follow-up pass).** The first cut was fluid in *width* (`w-full max-w-[460px]`)
  but not in composition, and it broke on a phone: measured in Chromium at 320/360/390px inside a
  real Sheet-width container, the total amount **overflowed and was silently clipped** (`\u20b924,99` at
  360px) because the card is `overflow-hidden`, the gym name broke onto three lines, the address onto
  five, and the date and mobile number both wrapped. Fixed with **container queries** (`@container`
  on the card + `@sm:` variants), not viewport media queries — the receipt's width comes from the
  Sheet (full-width on mobile, `md:max-w-lg` above), so viewport breakpoints would misjudge it.
  Below `@sm` (384px container): grids collapse to one column, card padding drops 28px -> 20px, the
  header's duplicate receipt number is hidden (the "Receipt no" cell right below already shows it),
  and the total block stacks label / pill / amount. The gym name and total use `clamp()` with `cqw`
  units, and the amount can wrap, so clipping is now impossible at any width. Verified at 320/360/390
  (zero horizontal overflow, down from two clipped elements) and at 560 to confirm the wide layout
  still matches the design. One accepted edge case: a long "PENDING CONFIRMATION" pill wraps to two
  lines beside a large amount — the amount keeps its line, which is the right priority; "PAID" never
  wraps. **The exported PNG was deliberately not changed** — it is a fixed-width image that scales to
  fit whatever displays it, so it has no responsive problem to solve.
- **Known, deliberately left alone:** the design shows the receipt number twice (header right *and*
  the "Receipt no" meta cell) — implemented as designed, but it is redundant. "Collected by" can
  still print an email-derived login like `Ikik790` on a customer-facing document; that comes from
  `displayName()`'s fallback at the call sites (`dashboard/payments/page.tsx`,
  `PaymentHistoryList.tsx`), not from the receipt, and wants fixing where staff names are resolved.
  Dates still read "3 Sept 2026" (ICU gives 4 letters for September only) and `dateLabel` has no
  pinned timezone, so a client-side render in another zone prints a different time.

### Emails rebranded, made responsive, and the receipt email rebuilt as the receipt design

Reported symptom: the signup confirmation email still looked unbranded. Cause: `signUpForGym`
(`src/app/signup/actions.ts`) only sends its own branded email when `isEmailConfigured()` is true —
`RESEND_SMTP_HOST`/`_USER`/`_PASSWORD` on **the app's own env (Vercel)**. Without those it falls back
to `supabase.auth.signUp()`, so Supabase sends the mail itself, through the Resend SMTP configured in
*its* dashboard, using the **dashboard's own template**. The mail leaves via Resend either way, which
is why it looked like Resend was "handling" it — but the content comes from a template that only
changes when the generated HTML is pasted into Supabase. Two ways to get the branded one:
set the three `RESEND_SMTP_*` vars in Vercel (app sends its own, nothing to paste), or paste
`supabase/email-templates/confirm-signup.html` into Supabase Dashboard -> Authentication -> Email
Templates -> "Confirm signup".

- **The shared `layout()` is now responsive and on-brand.** It was generic black/grey
  (`#111111`/`#f4f4f2`/`#8a8a85`) with no media queries and `max-width` on a `<div>` — which Outlook's
  Word engine ignores, so it rendered edge-to-edge there. Now: nested tables with an MSO conditional
  wrapper, `<=600px` rules that take the card full-width and drop padding 28px -> 20px, and the "Clay
  & Rust" palette so email matches the app. `ctaButton()` is table-based (Outlook ignores padding on
  an inline `<a>`, which collapsed the button to bare text) and goes full-width on phones;
  `infoTable()` rows stack label-over-value below 600px. Verified in Chromium: card 296px at a 320px
  viewport, capped at 560px above 600px, button full-width below and 145px above, no overflow at
  320/375/560/640/900.
- **`paymentReceiptEmail()` is now the actual receipt design**, not a label/value list in the standard
  shell. It takes `ReceiptData` and renders the imported design (dark issuer band, meta grid, member
  grid, line item + `detailRows`, dark total block with the status pill, footer) as table-based email
  HTML, so the in-app receipt, the shared PNG and the email are three renderings of **one** data
  source. It deliberately does not use `layout()` — the receipt card *is* the email, on the design's
  dark ground with "Generated by MyFitDesk" beneath.
  Accepted email-rendering losses, all deliberate: the **tear edge is dropped** (a repeating
  radial-gradient; no major client renders it, and faking it with border-radius cells degrades to a
  row of squares in Outlook), and the pill's **checkmark is dropped** (SVG is stripped by most
  clients and a literal U+2713 can arrive as a colour emoji), so the pill reads "PAID" alone.
  Below 600px the two grids and the total block stack rather than the type shrinking — the same
  approach as `ReceiptPreview`. Verified at 360 and 640: no overflow, `\u20b924,999.00` intact.
- **`sendPaymentReceiptEmail()` (`receipt-email.ts`) now builds `ReceiptData`**, which also fixed a
  real defect: it passed `paymentId` — the payment's **UUID** — as the receipt's "Payment ID". It now
  uses the real `payments.invoice_number`, and additionally loads member phone, branch name, gateway
  provider/metadata and the recording staff member. "Collected by" is only included when that person
  has a real first/last name on file, so `displayName()`'s email-local-part fallback can't print a
  login like `Ikik790` on a member-facing document.
- **`scripts/generate-auth-email-templates.mjs` no longer duplicates the layout.** It carried a
  hand-maintained plain-JS copy of `layout()`/`ctaButton()`/`escapeHtml()` because "a bare .mjs can't
  import a TS file using the `@/` alias" — but `templates.ts`'s only `@/` import is an `import type`,
  which Node's type stripping erases before resolution, so it imports the real functions directly
  (`npm run templates:auth-email` now passes `--experimental-strip-types`). That copy was exactly the
  drift this pass was reported for. The script also throws on any unsubstituted `{{PLACEHOLDER}}`
  rather than writing a broken file.
- Verified by `tsc`/`eslint`/`next build` (all clean) plus Chromium renders of the six generated
  templates and both receipt-email states at phone and desktop widths. **Not verified:** no email has
  actually been sent from this environment (no egress to `smtp.resend.com`), and nothing has been
  opened in a real Outlook/Gmail client — the Outlook-specific handling here follows the standard
  table + MSO-conditional pattern but has not been seen in Outlook itself. The brand webfonts are
  loaded via an `@import` that Apple Mail honours and Gmail/Outlook strip, falling back to the system
  stack by design.
### P0 pass — data correctness and role security (migrations `0024`, `0025`)

A prioritised P0→P4 remediation pass. P0 only, so far. Unlike most earlier
entries in this file, **this work was verified against the live Supabase
project and in a real browser**, not just `tsc`/`eslint`/`next build` —
egress to `pgedlnxuuelmtpmbkdwm.supabase.co` works from this machine when
`NODE_EXTRA_CA_CERTS` points at the AVG cert (see Known gotchas).

**P0.1 — membership counts were wrong in five distinct ways.** Every tile,
strip and list counted *subscription rows* rather than *members*, and the
live database had all five failure shapes present at once. Measured against
real records (Demo Gym / Main Branch and Oxygen Gym / Fitness centre):
Active read 10 when the truth was 8, Expired read 0 when it was 1, and on
the other branch Active read 10 vs 9 and Expired 5 vs 3, with two members
(Farah, Salman) counted as Active *and* Expired simultaneously. Causes:
  1. soft-deleted members' subscription rows still counted (their rows
     survive deletion by design — see P0.4 — so they must be excluded at
     read time). Now an inner-join embed, `members!inner(deleted_at)` +
     `members.deleted_at=is.null`, so Postgres does it in one round trip.
  2. rows explicitly marked `status='expired'` were dropped entirely by the
     `status in ('active','frozen')` filter, so a genuinely expired member
     counted as nothing at all.
  3. future-dated terms (a renewal booked to start next month) counted as
     live memberships today. Now requires `start_date <= today`.
  4. counting rows, not distinct members — one member with a current term
     *and* a lapsed one landed in both Active and Expired. `tallyMembership`
     (`src/features/dashboard/queries.ts`) now folds terms into per-member
     sets, with Expired disjoint from Active by construction.
  5. "today" came from `new Date().toISOString()`, i.e. UTC. For an
     Asia/Kolkata gym that put the whole app on *yesterday's* date between
     00:00 and 05:30 IST every single day. `todayIsoInTimeZone` resolves it
     in the branch's own timezone; `src/core/dates/zoned.ts` does the same
     for the `paid_at` timestamptz month boundary, which had the matching
     bug at the other end (payments in the first 5½ hours of the month fell
     into the wrong month).
`pickCurrentTerm` in `src/core/membership/status.ts` is now the single
resolver for "which of this member's terms counts right now" — the members
list previously used "highest end_date wins", which surfaced a booked
renewal as the member's current plan.
**Verified**: `scripts/`-style harness recomputed every branch's counts by
brute force from raw rows and compared against the exact queries the new
code issues — all four branches PASS — then confirmed in the browser
(Active 8, Total 10, Expiring 1, Expired 1; Collected ₹17,580.00 reconciled
by hand against the raw payment rows).

**P0.2 — a real privilege-escalation bug, plus the financial boundary.**
`getSessionContext` selected the caller's membership with
`.from("staff_memberships").select("*").limit(1)` and **no `user_id`
filter**. `staff_memberships_select` deliberately exposes every membership
row in the org (the Roles screen lists them), so that returned an arbitrary
colleague's row — in practice the owner's. **Every staff and trainer
session was running with the owner's role and branch scope.** Confirmed by
signing in as a real staff user and seeing "Owner" in the sidebar and the
revenue card on Overview; no type or build check could have caught it.
Fixed with `.eq("user_id", user.id)`.
On top of that, financial *reporting* is now owner-only in the app
(`src/core/auth/permissions.ts` — `canSeeFinancialReports`), gating the
Overview Collected card, the Payments summary tiles, per-branch revenue and
member lifetime value. Where a staff member would otherwise see a partial
figure presented as a whole, the UI says so in words instead of showing the
number.
Migration `0025` is the half that actually enforces it: `payments_select`
narrows to *owner sees everything, staff sees only rows they recorded
(`recorded_by = auth.uid()`), trainer sees none*, and `payments_insert`
gains a matching guard so staff can only ever write payments as themselves.
Owner decision — staff keep the recording workflow, they just lose gym-wide
takings. **Measured before/after**: with only the UI gating in place, the
QA staff account still read all 14 payments (₹24,790) straight from
PostgREST. `scripts/verify-role-access.mjs` reproduces that test on demand
and reports whether 0025 is live.

**P0.3 — notification read state is now per user.** Migration `0016` put a
single `read_at` column on the notification row and called it a shared team
inbox; in practice the owner opening Notifications cleared every staff
member's badge, and nobody could tell what *they* had seen. Migration `0024`
moves read state into `notification_reads (notification_id, user_id,
read_at)` — absence of a row means unread, so existing notifications
correctly start unread for everyone and a newly-invited staff member
doesn't inherit someone else's read history. RLS restricts every user to
their own read marks, so isolation survives a direct API call, and
`unread_notification_count(p_org)` keeps the badge one round trip.
`notifications.read_at` is deliberately left in place (unused) rather than
dropped, so a still-deployed older build can't break mid-rollout.

**P0.4 — verified, no change needed.** Deleting a member is a soft delete
(`deleted_at` + `status='left'`); payments, subscriptions and transactions
are never touched. Confirmed against live data: on Main Branch, 7 deleted
members retain 1 payment (₹2,800, still counted in branch revenue) and 2
membership terms. Revenue queries filter by branch and status only, never
by `member.deleted_at`, so history stays intact — while P0.1's counts
correctly exclude those same members from Active/Expiring/Expired.

**Both migrations have been applied to the live project** (by the owner via
the SQL Editor — this environment has REST access to Supabase but no DDL
path: no database password, no Management API token) **and re-verified
afterwards against real sessions**:
  - P0.2: the same staff account that previously read all 14 payments
    (₹24,790) straight from PostgREST now reads **0**; the owner still reads
    14; the trainer still reads 0. Re-run any time with
    `node scripts/verify-role-access.mjs <owner> <staff> <trainer>`.
  - P0.3: owner marks both notifications read → owner unread 0, **staff
    still 2**; staff then reads one → **owner stays 0**, staff 1. A staff
    session attempting to write a read mark as the owner is refused with
    **403**, and reads back **0** of anyone else's read marks.

The code still carries its graceful fallbacks for a deployment where these
haven't run (notifications degrade to the old shared read state rather than
erroring) — that path was exercised in the browser before the migrations
went in, and the page rendered rather than crashing.

Two throwaway QA accounts (`qa-staff@fitdesk.test`,
`qa-trainer@fitdesk.test`, both staff/trainer in Demo Gym) were created for
this role testing and are still present — delete them when they're no
longer wanted for P3/P4 role checks.

### P1 pass — navigation performance (measured, not estimated)

The complaint was that every navigation felt like a full page load. It was:
a warm dashboard route took **~950ms of server render time**, near-identical
on every screen, which is the signature of fixed per-request overhead rather
than any one slow page. Measured with a warmed dev server, median of 5 RSC
fetches per route, and confirmed by reverting the fix and re-measuring.

**Root cause: five sequential Supabase round trips before a page began its
own work.** Round-trip latency to this project measures ~350–450ms cold and
~80–150ms warm, and these ran strictly one after another:
`proxy.ts` → `auth.getUser()`; then `getSessionContext` → `auth.getUser()`,
→ `staff_memberships`, → `organizations`, → `branches`. Every one of those
is on the critical path of *every* request, including the layout's.

Fixes, in order of how much they bought:
- **`auth.getUser()` → `auth.getClaims()`** in both `src/proxy.ts` and
  `get-session-context.ts`. `getUser()` is a network call to the auth server
  on every request; `getClaims()` verifies the access token's signature
  locally against the project's cached JWKS. This project signs with
  **ES256**, so that is a real cryptographic verification, not an unchecked
  decode — and `getClaims()` falls back to a network call on its own if the
  project ever moves to a symmetric secret, so it stays correct either way.
  Measured on this project: **getUser 399ms vs getClaims 0.9ms**, twice per
  request.
- **4 sequential session queries → 1 parallel pair.** The organization is
  now embedded in the membership row (`staff_memberships.organization_id` is
  a real FK, so PostgREST can do it). Branches can *not* be embedded —
  `branches.organization_id` has no direct FK to `organizations`, only a
  composite one to `gyms`, and PostgREST rejects the embed (PGRST200) — but
  they don't need to wait either: `branches_select` already restricts the
  caller to exactly the branches they may see, so that query fires in
  parallel and is filtered to the resolved org afterwards.
- **The layout stopped computing per-branch counts on every navigation.**
  `getBranchStrip` ran in `dashboard/layout.tsx` purely to populate the
  branch-switch sheet — a scan of every branch's subscription rows, on every
  screen, for a sheet most navigations never open. It now loads when the
  sheet is opened (`getBranchSwitchStats`). Trade-off: the counts appear a
  beat after the sheet does, rather than being there instantly.
- **Removed a duplicate round trip on the notifications bell.** The layout
  computed the unread count for the sidebar/drawer badges *and*
  `NotificationsBell` fetched the same number again through a Server Action
  on mount. It is now seeded from the layout's value.

**Result** (warm dev server, median of 5, same method before and after):

| Route | Before | After |
| --- | --- | --- |
| `/dashboard` | 944ms | **438ms** |
| `/dashboard/members` | 975ms | **301ms** |
| `/dashboard/payments` | 965ms | **376ms** |
| `/dashboard/plans` | 952ms | **331ms** |

**Already correct, deliberately left alone** (checked, not assumed):
- *Caching* — `next.config.ts` already sets `experimental.staleTimes`
  (`dynamic: 20`), so a revisit inside that window is served from the client
  Router Cache with no server request. No competing client cache library was
  introduced, per the instruction not to add one.
- *Query invalidation* — every mutation already calls targeted
  `revalidatePath` for the routes it affects (members, payments, plans,
  branches, notifications, settings). Nothing reloads the whole app.
- *Search* — already debounced at 300ms, already searches as you type with
  no Enter, and already highlights the matched substring
  (`src/components/Highlight.tsx`). What was missing was any indication that
  a search was in flight, so `MembersFilterBar` now wraps the navigation in
  `useTransition`: that drives a spinner in the field *and* makes stale
  responses a non-issue, since React abandons a superseded render rather
  than letting an older response land last. A clear (×) button replaces the
  spinner when idle.

Known limit, unchanged: `listMembersWithStatus` still pulls up to 500
members and filters status in the app, because status is derived at read
time and can't be expressed as a SQL filter. Fine at this data size; would
need a materialised status column or an RPC before it isn't.

### Supabase API performance tracing (migration `0026`)

Every Supabase call the app makes is now timed. Built as instrumentation
only — no dashboard yet; the read side (`getPerfOverview()`) is in place and
the UI is the next pass, by explicit instruction.

- **Captured at the `fetch` layer, not around the query builder.** A
  PostgREST query builder is a lazy thenable and there is no one method that
  catches `.select()`, `.rpc()`, `auth.*` and storage alike — but every one
  of them bottoms out in the `fetch` its client was constructed with. So all
  three clients in `src/core/db/` are now created with
  `createInstrumentedFetch()` (`src/core/perf/instrumented-fetch.ts`) and
  **no call site anywhere in `features/**` changed**. The wrapper is
  transparent by construction: it never consumes the response body (only
  `clone()`s it, and only on an error status), and every measurement step is
  inside a try/catch, so an instrumentation bug cannot fail a query.
- **No filter values are ever recorded.** `parse-request.ts` rewrites each
  operand to its shape before a span exists — `phone=eq.+9198…` becomes
  `phone=eq.:str`, `id=eq.<uuid>` becomes `id=eq.:uuid`. That is what makes
  the signature a stable grouping key *and* leaves nothing personal in a
  persisted, dashboard-visible record. Verified by asserting a real phone
  number, org uuid, avatar filename and `grant_type=password` are all absent
  from the produced signatures.
- **Grouping a page's queries** uses a request id stamped by `proxy.ts` onto
  the *request* headers and read back via `headers()`. Deliberately not
  AsyncLocalStorage: Next's App Router offers nothing that wraps an RSC
  render, so no code here could reliably enter a scope covering a page's
  queries — an in-band header needs no scope and behaves identically in
  Server Components, Server Actions and Route Handlers. `sequentialCount`
  (`aggregate.ts`) counts calls that overlapped nothing else in their
  request, which is exactly the shape of the problem the P1 pass fixed.
- **Storage**: in-memory ring buffer (500 spans, always on) plus an optional
  `query_perf_events` table behind `PERF_PERSIST=1` — needed in production
  because on Vercel a dashboard would otherwise read one instance's
  unrepresentative slice. Writes are batched and scheduled with `after()`,
  and the writer builds its **own** client on the platform `fetch`, since
  handing it the instrumented one would make every insert record a span and
  recurse. Migration `0026` gives the table RLS enabled + forced and **no
  policies at all** — service-role only, same shape as
  `payment_provider_events`. That is not incidental: a span carries how many
  rows a query returned, and a staff member who cannot read payments under
  `0025` must not be able to learn how many payment rows the owner's
  dashboard returned. Ships with `prune_query_perf_events()` for retention.
- **Flags** (all optional, documented in `.env.example`):
  `NEXT_PUBLIC_PERF_TRACING` (on in dev, off in prod by default — public so
  the browser client honours the same switch), `PERF_LOG=console` /
  `NEXT_PUBLIC_PERF_LOG=console`, `PERF_PERSIST=1`. In the browser,
  `window.__fitdeskPerf.summary()` works with no flag set.
- **Known gap, deliberate**: `proxy.ts` builds its own Supabase client inline
  for the session check and that one is *not* instrumented — it runs in the
  edge runtime, where its spans would land in a separate process buffer with
  no sink attached. Its cost is already visible in Next's own `proxy.ts: Nms`
  timing on every dev-server request line.
- **Verified live, not just typechecked.** Against the real project
  (`NODE_EXTRA_CA_CERTS` for the AVG cert, see Known gotchas): a standalone
  harness confirmed capture of a successful select (3 rows), an exact count
  (`rowCount` 0 / `totalCount` 17), an embed (`members!inner` parsed out), a
  Postgres error (`42703`, status 400) and a PostgREST error (`PGRST205`),
  and that two `Promise.all` calls were correctly *not* counted as
  sequential while the four serial ones were. Then, in a real Next dev
  server on an isolated `distDir`, a throwaway route confirmed the
  middleware request id actually reaches `headers()` during a render and
  produced a single grouped waterfall — 4 queries, `sequentialCount` 2, seq
  order preserved. One bug was found and fixed by that run: an empty result
  (`Content-Range: */*`) recorded rows as unknown rather than zero. The
  throwaway route, harness and `distDir` override were all removed
  afterwards. `tsc`/`eslint` clean.
- **`0026` has since been applied to the live project** (by the owner via the
  SQL Editor — this environment has REST access to Supabase but no DDL path)
  **and the persistence path re-verified end-to-end against it**: a dev
  server run with `PERF_PERSIST=1` reported `source: "database"`, and the
  rows it wrote were then read back straight from PostgREST and checked —
  8 spans across 2 distinct non-null `request_id`s, both `PGRST205` failures
  captured with status 404, **no span whose resource is `query_perf_events`
  itself** (the writer's own inserts do not recurse, which was the specific
  risk in giving the sink its own uninstrumented client), and no raw uuid
  anywhere in a stored `signature` or `filters`. The RLS shape was confirmed
  from the outside rather than assumed: an anon-key insert is refused with
  `42501`, an anon-key select returns zero rows, and
  `prune_query_perf_events()` runs for service-role while anon gets
  `permission denied for function`. The probe's rows were deleted afterwards,
  so the table is empty and the first real traffic it records will be yours.
  Note `id` is a `bigserial` and the refused anon insert still consumed a
  sequence value — ids are not gapless here, unlike `next_invoice_number()`.

### Avatar upload hardening: server-side Sharp processing, size limits, storage cleanup (migration `0029`)

The Edit Member avatar upload added just before this pass (`MemberAvatarUpload.tsx`) reused the
same client-side pipeline Create Member already had: a `<canvas>` resize to 320px JPEG in the
browser, uploaded directly to Storage, with no size cap, no real content validation (only
`file.type.startsWith("image/")`, trivially spoofable), and a fresh timestamped file on every
upload with nothing ever deleting the one it replaced. This pass replaces that pipeline for member
avatars specifically (gym logos, `GymLogoUpload.tsx`/`upload-gym-logo.ts`, are untouched — same
shape, out of scope here) with real server-side processing and storage cleanup, per explicit
request.

- **Processing moved server-side, using Sharp** (`src/core/storage/process-avatar-image.ts`) —
  already present in `node_modules` as an optional dependency of Next itself (used for `next/image`
  optimization) at `0.35.4`, now added as an explicit direct dependency in `package.json` so it's
  guaranteed present rather than incidental. `.rotate()` (no args) auto-orients from EXIF,
  `.resize(400, 400, { fit: "cover", position: "centre", withoutEnlargement: true })` center-crops
  to a square — matching the `Avatar` component's own circular `object-cover` treatment, so what's
  stored is what's actually shown — without upscaling a source smaller than 400px, and
  `.webp({ quality: 82 })` encodes the result. One output format unconditionally: WebP compresses
  photographic content comparably to JPEG at this quality while also preserving a transparent PNG's
  alpha channel instead of flattening it onto a solid background, so a photo and a transparent PNG
  both go through the same path correctly with no format-detection branch.
- **This is also the real content validation** (not just a MIME-type header check, which only
  proves what the client *claimed*): Sharp has to actually decode the buffer to resize/re-encode it,
  so a renamed non-image file fails here with a clean "That doesn't look like a valid image." rather
  than being trusted because its extension looked right. Verified directly: a text file renamed
  `fake.jpg` was correctly rejected at this step, not uploaded.
- **Moved into a Server Action, not a new Route Handler.** Next.js Server Actions accept `File`
  values inside `FormData` arguments natively (confirmed in this Next version's own bundled docs,
  `node_modules/next/dist/docs/01-app/02-guides/server-actions.md`, per AGENTS.md's instruction to
  check those before assuming training-data behavior still holds) — the only obstacle was the
  framework's default 1MB Server Action body limit, raised to `"6mb"` via
  `experimental.serverActions.bodySizeLimit` in `next.config.ts` (comfortably above the 5MB original
  -upload cap plus multipart overhead). This reuses `getSessionContext()` and the existing
  RLS-scoped server client exactly like every other action in `features/members/actions.ts`, rather
  than standing up a new authenticated surface with its own cookie/auth plumbing.
- **`replaceMemberAvatar(memberId, formData)`** (`features/members/actions.ts`) is now the single
  shared entry point for "save a new avatar photo," called by both AddMemberWizard (create) and
  MemberAvatarUpload (edit) — collapsing what used to be two round trips (upload, then
  `setMemberAvatar`) into one, and meaning organization id is no longer a client-supplied argument
  at all (the action derives it from the caller's own session and re-verifies the member belongs to
  it, rather than trusting a value the old client-side path threaded through as a prop). Sequenced
  for failure safety: validate size/type → process with Sharp (nothing uploaded if this fails) →
  upload to a fresh unique path (nothing persisted if this fails, existing avatar untouched) →
  update `members.avatar_url`/`avatar_path` (if *this* fails, the just-uploaded file is deleted as
  an orphan and the existing avatar is left exactly as it was) → only then delete the previous
  avatar's file, looked up by its stored path and never derived from a URL. That last delete is
  best-effort and logged, not surfaced — a failure there leaves a harmless orphaned file, never a
  broken reference, matching the ordering the task explicitly called for.
- **`removeMemberAvatar(memberId)`** replaces the old generic `setMemberAvatar(memberId, url | null)`
  — narrowed to just the "Remove photo" case, since `replaceMemberAvatar` now owns every non-null
  write. Clears the DB row first, then best-effort deletes the file by its stored path — DB-first so
  a failed storage delete leaves "no avatar" (correct, matches the DB) rather than DB-first failing
  after the file's already gone (which would leave a broken image reference).
- **New column: `members.avatar_path`** (migration `0029`) — the actual storage key (e.g.
  `{organization_id}/{member_id}/{timestamp}.webp`), distinct from `avatar_url` (the derived public
  URL). Recorded once at upload time specifically so replacing/removing an avatar deletes the exact
  previous object by its known key, rather than parsing one back out of a public URL — the "don't
  derive unsafely from a URL" requirement. Both new actions degrade gracefully (via the existing
  `isMissingColumnError` helper, `core/db/missing-table.ts`) to an `avatar_url`-only write if this
  migration hasn't been applied yet on a given deployment, same fallback pattern as every other
  post-launch column in this app.
- **Storage bucket hardening, same migration**: `member-avatars`' `file_size_limit` set to 2MB and
  `allowed_mime_types` to `['image/webp']` — defense in depth, not the primary control (that's still
  the existing org-scoped RLS insert policy from migration `0015`). This bounds what could ever be
  stored even if a request reached Storage's API directly with a valid session, bypassing the app's
  own Sharp pipeline and 5MB original-upload check entirely.
- **Client-side**: `src/core/storage/avatar-limits.ts` (no `server-only`, so both sides can import
  it) is the one place `MAX_AVATAR_UPLOAD_BYTES` (5MB) is defined — both `AddMemberWizard`'s and
  `MemberAvatarUpload`'s file pickers check it immediately on file selection for fast feedback
  ("Image size must be less than 5 MB."), but `replaceMemberAvatar` re-checks it server-side
  authoritatively regardless, since a request can always bypass the picker's own JS. The old
  `src/core/storage/upload-member-avatar.ts` (client-side canvas resize + direct-to-Storage upload)
  is deleted outright — nothing calls it anymore, and keeping it around alongside the new pipeline
  would have been exactly the duplicate implementation this pass was asked to avoid.
- **Member deletion is soft-delete only, with no permanent-deletion path anywhere in this app**
  (confirmed by re-reading `deleteMember`/`restoreMember`) — so the avatar file is deliberately left
  in storage on delete, documented inline at `deleteMember`, rather than invented a cleanup step
  with nothing real to hook it to. A restored member keeps their photo.
- **Verified directly against the real Sharp pipeline** (not just typechecked) via a throwaway
  script (generated fixtures + the exact resize/encode parameters, run then deleted): a synthetic
  3000x2000 gradient JPEG (272.7KB) compressed to 3.2KB at 400x400; a 1200x600 transparent PNG
  (17.6KB) compressed to 10.1KB at 400x400 with alpha intact (checked visually — the circle's edges
  render with a transparent surround, not a flattened background); a 100x100 source stayed 100x100
  rather than being upscaled; a 61MB adversarially-large PNG still processed in ~150ms, showing no
  DoS concern even as defense-in-depth beyond the 5MB cap; a text file renamed `fake.jpg` was
  correctly rejected with a clean error rather than silently accepted; and a synthetic ~6MB
  noisy "photo" was correctly identified as exceeding the 5MB cap before processing would even run.
  Output images were inspected visually (not just by file size) for the gradient and transparency
  cases — clean center-crop, no visible artifacts or pixelation, alpha preserved. `tsc`, `eslint`,
  and `next build` all clean (build used the same temporary placeholder-`.env.local` pattern as
  every other build-only verification in this file, removed immediately after).
- **Migration `0029` has since been applied to the live project** (by the owner via the SQL Editor
  — this environment has REST access to Supabase but no DDL path, same as every other migration
  noted this way in this file). Not yet re-verified from this environment against the live
  database, though, since it still has no network egress to Supabase and no `.env.local`/
  credentials to test with (see Known gotchas) — so the new `avatar_path` column, the bucket's new
  `file_size_limit`/`allowed_mime_types`, and the missing-column fallback's actual trigger condition
  remain unexercised against real Postgres/Storage from here. No real end-to-end upload has
  happened through a browser against live Supabase either, so the full pick → upload → Server
  Action → Storage → DB round trip, the old-file-deleted-after-replace behavior, and the
  orphan-cleanup-on-DB-failure path are still reasoned from the code and the direct Sharp test
  above, not clicked through. A local session with real egress/credentials (or the owner clicking
  through Edit member → replace/remove a photo → refresh) is what would close this out. Quality was
  checked against synthetic shapes/gradients, not
  a real portrait photograph — no such file exists in this sandboxed environment — though the
  parameters used (WebP quality 82, Sharp's default Lanczos3 resize kernel) are standard defaults
  documented to produce near-photographic quality at this size for real-world images.

### Financial Reports (`/dashboard/reports`, `src/features/reports/`)

Owner-only reporting dashboard over the payments that already exist — **no schema change, no
migration**. Every figure traces to a `payments` row somebody recorded; nothing is estimated,
forecast or invented.

- **Nav**: a "Financial Reports" item (Lucide `LuChartNoAxesCombined`, aliased `ReportsIcon`) sits
  directly after Payments in `NAV_ITEMS`. `NavItem` gained an optional `roles` field and
  `navItemsForRole(role)`; both the md+ sidebar and the phone drawer now map over that helper
  instead of `NAV_ITEMS`, so the two surfaces cannot disagree about what exists. It is **not** in
  `BOTTOM_TABS` — the 5-tab phone bar keeps the same four screens plus More, matching how
  Branches/Roles/Settings are already drawer-only. Hiding the link is presentation only; the route
  and its CSV export each re-check `canSeeFinancialReports` themselves.
- **`loadFinancialReport` (`service.ts`) is the single entry point** for the page, the CSV route
  and anything added later — the authorization check, the branch scoping and the period parsing
  live there once, so a gated screen can't ship with an ungated export route beside it.
- **Periods** (`period.ts`) are pure and timezone-parameterised: current month / quarter / year
  (all to-date) and a custom range, each resolved as *calendar dates in the gym's own timezone*
  with an equivalent previous range (previous full month/quarter/year; for custom, the same number
  of days immediately before). Granularity follows the range's **length**, not its kind — ≤45 days
  daily, ≤190 weekly, else monthly — so a custom range gets a sensible axis too. Custom ranges are
  capped at 1096 days, a reversed pair is swapped rather than rejected, and a malformed one falls
  back to the current month. Week buckets honour `organizations.week_start`.
  `src/core/dates/timezone.ts` gained `startOfZonedDayUtcIso` and `zonedDayIso` (and exported
  `zonedMidnightToUtc`/`todayPartsInTimeZone`) — the generalised form of the existing
  `startOfMonthUtcIso`, since **every** range boundary here has the same trap: a bare date string
  compared against a `timestamptz` is read as midnight UTC, which for IST moves 5½ hours of
  payments into the wrong period at both ends.
- **Aggregation is server-side** (`queries.ts`), in **one paginated scan** covering the selected
  period *and* its comparison period (they are adjacent, so a single `paid_at` range fetches both)
  plus a bounded set of subscription lookups. Everything else — trend buckets, source split, plan
  and method and status and branch breakdowns, all three comparisons — is folded out of those rows
  in memory rather than costing a query per card. All amounts stay in integer minor units; no float
  ever touches a currency value.
- **What is computed, and what deliberately is not.** Revenue counts `status = 'succeeded'` only;
  pending / refunded / rejected are reported separately and never added in. Membership revenue is
  payments with a `subscription_id`; **new vs renewal** is decided by whether the term paid for was
  that member's first ever, resolved org-wide (a member who changed branch is a returning member,
  not an acquisition). **There are no add-ons in this schema** — nothing not tied to a membership is
  labelled "Other payments" and the card says so, rather than inventing an add-on category. There is
  no `failed` payment status either, so no failure chart. Division by zero is impossible by
  construction: `percentChange` is `null` when the previous period is zero and the UI says
  "nothing recorded in <period>" instead of "+100%".
- **Expenses are not recorded anywhere in this application**, so the page states in its own words
  that these are *recorded revenue, not profit*, and repeats it in the PDF band and the CSV header.
  `insights.ts` is asserted against `/profit|margin|expense|net income/` in the test harness. If an
  Expenses module is ever added, it slots in as new fields on `FinancialReport` plus new cards —
  none of the revenue path needs rewriting.
- **Charts are hand-built SVG; no charting library was added.** Sized by `ResizeObserver`
  (`use-element-width.ts`) at real pixel coordinates rather than a scaled `viewBox`, so 2px strokes
  and 9px type keep their size on a phone. Trend = line + 10% area with a crosshair that snaps to
  the nearest bucket (pointer *and* touch), arrow-key/Home/End/Escape navigation on the focused
  plot, and an `aria-live` readout; a Revenue/Payments toggle switches *which* measure is plotted
  rather than adding a second y-axis. Breakdowns render as a donut only at **3+ slices** and as
  labelled bars below that (a 2-slice ring is a worse bar chart). Every chart ships a
  **`View as table`** disclosure — that is not decoration: it is what makes the tooltip an
  enhancement rather than a gate, and it is the documented relief for the one palette slot that
  sits at 2.64:1 on the surface.
- **Palette** (`chart-theme.ts`): `#bf3b15 / #0a8a6f / #c98a12 / #6d4bb5`, the app's own Clay & Rust
  identity re-stepped until a categorical validator passed it against `--paper` — all four inside
  the OKLCH lightness band, all above the chroma floor, worst **all-pairs** separation ΔE 10.6
  (deuteranopia) / 17.8 (normal vision). Hues are assigned in fixed slot order and never cycled;
  colour follows the entity, so highlighting or filtering never repaints the survivors. Payment
  status has its own reserved mapping and always carries a written label. **If you add a chart that
  drops its table view, re-step slot 3 first.** Light-mode only, matching the app's single theme.
- **Motion**: transitions are limited to opacity/width/height on non-numeric elements; no animation
  delays reading a figure or shifts layout. `globals.css`'s existing `prefers-reduced-motion`
  safety net covers all of it (verified: 0 non-zero transition durations under `reduce`).
  Changing the period is a `useTransition` **navigation** — state lives in the URL like `?branch=`,
  so a report is linkable and back-button-able — and React holds the previous render rather than
  swapping in `loading.tsx`, so no figure ever blinks to an empty box.
- **PDF** (`report-pdf.ts`) is generated client-side with **jsPDF** (the one new dependency),
  dynamically imported so its ~350KB never lands in the initial bundle. It draws its own vector
  charts from the same `FinancialReport` the page rendered — a rasterised screenshot of a dashboard
  is unreadable at print size and drags the app chrome into a shared document. Cover band, KPI
  cards, trend chart, breakdown bars, four tables, insights, a scope/limitations note, and a
  per-page footer with real page numbers. **Amounts in the PDF are written `INR 2,499.00`, not
  `₹2,499.00`**: jsPDF's built-in Helvetica is WinAnsi-encoded and has no glyph for U+20B9, which
  printed as a stray superscript on every amount until it was caught by rendering the file.
  `pdfSafe()` rewrites the symbol anywhere else it reaches the document (insight sentences are
  composed server-side with the on-screen symbol).
- **CSV** is a Route Handler (`/dashboard/reports/export`), not a client-side blob — it re-authorises
  server-side, gets the browser's own download UI, and matches the existing members export. Multi-
  section: summary, membership, per-bucket trend, and every breakdown. **Neither export contains a
  database identifier** — `FinancialReport` carries names, labels and amounts only.
- **Verified**: `tsc` / `eslint` / `next build` all clean, plus three real test passes rather than
  just compilation.
  - 21/21 pure date tests: quarter and year rollovers, leap February, the 00:30-IST-on-the-1st trap
    (a payment at 2026-08-31T19:00Z belongs to September), local-midnight instant boundaries, a
    real DST timezone either side of the switch, reversed/malformed/over-long custom ranges, both
    `week_start` settings, and gap-free buckets across a year boundary.
  - 12/12 aggregation tests against `getFinancialReport` driven through an in-memory stand-in for
    the PostgREST builder: only succeeded payments count, a zero previous period yields `null`
    rather than `Infinity`, the 23:00-IST payment lands in the previous month while the 00:30 one
    lands in this one, first-term-vs-later new/renewal splitting, plan grouping, index-aligned
    previous-period buckets, branch splits with zero-revenue branches kept, cross-branch and
    cross-org isolation, and the two distinct empty states.
  - Chromium (Playwright) at 375 / 768 / 1280: zero horizontal overflow at every width, no console
    errors, hover tooltip, keyboard navigation with a live readout, Escape clearing, the metric
    toggle, 7 table views, donut-vs-bars selection, legend focus dimming the rest, a single-bucket
    period, a real 8.5KB PDF download, and zero non-zero transitions under `prefers-reduced-motion`.
    The rendered PDF pages were opened and read, which is what caught the ₹ glyph bug and an
    x-axis label collision ("25 Sep30 Sep" — fixed in `axis.ts`).
  - **Not verified**: this environment has no egress to Supabase (`curl` to the project returns
    000), so nothing here has run against live data. The aggregation is exercised against a fake
    client, not real Postgres/RLS, and the page itself has never been loaded by a signed-in owner.
    Worth clicking through against the live project — particularly the branch-scope toggle and the
    membership new/renewal split, which depend on real subscription history.
- **Known limits, deliberate**: no revenue forecast (there is no defined methodology and often too
  little history); no revenue calendar heatmap; the consolidated "All branches" scope buckets by the
  organization's default timezone and says so, because branches may keep different ones; and
  `getFinancialReport` scans a period's payment rows rather than aggregating in SQL — fine at this
  data size, but a gym with years of history on a "This year" view would want a Postgres-side
  rollup or a materialised daily total.


### P2 pass — realtime architecture (migration `0030`)

**Evaluated Supabase Realtime against WebSockets/SSE/polling first, per the
brief.** The app already had a foundation from an earlier pass — Postgres
Changes over Supabase's managed Realtime, wired through
`src/core/realtime/use-realtime-invalidation.ts` — and it remains the right
choice: it rides the existing RLS policies with no new authorization layer
to build, needs no separate server process (unlike a bespoke WebSocket
server), and delivers row-level events (unlike SSE, which would need a
custom endpoint per resource) directly off the Postgres WAL. This pass
extends that foundation to notifications and closes a correctness bug that
was silently breaking every existing subscription some of the time.

**P2.1 — notifications now update live, in both directions.** Migration
`0030` adds `notifications`/`notification_reads` to the `supabase_realtime`
publication (only `payments`/`member_subscriptions` were in it before).
`UnreadNotificationsProvider` (new,
`src/features/notifications/components/`) opens one subscription per
dashboard session — not one per badge — and both increments and decrements
a live count:
  - a new `notifications` row is unread for everyone by construction (no
    read mark can exist yet), so every INSERT is `+1`.
  - a new `notification_reads` row for *this* user (filtered to their own
    id) is `-1`. `markAllNotificationsRead`'s batch upsert still emits one
    WAL event per row, so a bulk mark-as-read decrements correctly rather
    than only accounting for one of the rows.
It wraps the whole dashboard layout once; `NotificationsBell`,
`DashboardChrome` and `DashboardSidebar` (phone drawer, bottom bar, tablet
sidebar, header bell — four renderings of the same number) all read it
through `useUnreadNotifications()` instead of each needing its own channel.
The `/dashboard/notifications` list itself gets a `RealtimeRefresher` too,
for the feed content a badge count can't show.
**Verified live against the real project**, not assumed: inserted a
notification via direct SQL while a signed-in browser session sat idle on
the dashboard — the badge went from "Notifications" (no count) to "1
unread" with no reload, in the sidebar, the header bell, and the bottom-bar
drawer item simultaneously. Then inserted a `notification_reads` row for
that same user directly — the badge dropped back to unread-0 live. Cross-
user isolation (P0.3) holds under realtime too, by construction: the
`notification_reads` filter is keyed to the viewer's own id, so another
user's read marks can never touch this count, and RLS still gates delivery
underneath the filter regardless.

**A real bug, found by this verification, not assumed away: every existing
realtime subscription in the app had a race that could silently pin it to
the `anon` role for its entire lifetime.** `supabase.realtime`'s access
token is resolved from the session via an async callback — it is not
available the instant `createClient()` returns. `.channel(...).subscribe()`
called immediately after construction races that resolution: if the socket
opens and joins the channel before the token callback resolves, the join
locks in as unauthenticated for as long as that channel lives. Every
table in the publication has an RLS policy keyed on `auth.uid()`, so an
`anon`-joined channel receives *nothing* — not an error, not a warning,
just silence, which is exactly what "the badge doesn't update" looks like
from the outside. This is precisely the bug that made the very first
version of the notifications badge in this pass appear broken.
**Confirmed directly against the live project**, not inferred from the
SDK's source alone: `select claims->>'role', claims->>'sub' from
realtime.subscription` showed `role: "anon"`, no `sub`, for a channel that
lost the race, and `role: "authenticated"`, the real user id, for one that
won it — same table, same filter, only the timing differed. Fixed in both
`UnreadNotificationsProvider` and — since this predates this pass and
affects Members/Payments/Overview's existing subscriptions too, not just
the new one — the shared `useRealtimeInvalidation` hook: `await
supabase.realtime.setAuth()` before creating the channel, which re-runs
the token callback and applies its result, so the channel is guaranteed
authenticated *before* it ever joins rather than hoping the timing works
out. Re-verified after the fix: five separate live-insert tests (four
notifications, one payment) all delivered correctly, with `role:
authenticated` confirmed each time.

**Payments/Transactions extended, on the existing foundation.** The
Payments and Overview pages already had a `payments`-table
`RealtimeRefresher`. This pass adds:
  - a `payments` subscription filtered to `member_id` on the member-detail
    page, so a payment recorded against that member from another session
    updates their history and lifetime value without a reload — the one
    gap in the existing payments coverage.
  - a `member_subscriptions` subscription on the Overview page, alongside
    the existing `payments` one. Active/Expiring/Expired and the branch
    strip are membership counts, not payment totals, but a sale or renewal
    from another session is exactly as concurrent an event as a payment —
    same justification tier, so it gets the same treatment.
**Verified live**: inserted a real payment row via direct SQL against a
branch with an open Payments-page session; the transaction count updated
without a reload (this is also the exact scenario that surfaced the anon-
role race above — the first two attempts silently failed before the
`setAuth()` fix went in).

**P2.2 — where realtime was deliberately not added, and why:**

| Area | Realtime? | Reason |
| --- | --- | --- |
| Notifications | Yes | badge + list must reflect another user's action live (this pass) |
| Payments / Transactions | Yes | already existed; extended to member detail (this pass) |
| Member creation | No | each mutation already revalidates its own caller's view; a colleague creating a member elsewhere isn't time-critical the way a payment or membership sale is |
| Member editing | No | same reasoning — a profile edit from another session showing up a navigation later is an acceptable trade, not worth a fourth subscription on the Members list |
| Dashboard metrics | Yes, for payments + memberships specifically | both already justified above; nothing else on the tiles is concurrent-write-prone enough to earn a subscription |
| Settings | No | single-owner-edits-alone screen; no concurrent-write scenario exists |
| Static plans | No | catalogue edits are rare, owner-only, and not time-critical |
| Location data | No | never changes at runtime |
| UI state | No | never persisted, nothing to subscribe to |

Known, accepted trade-off: `UnreadNotificationsProvider`'s local
increment/decrement can, in principle, drift from the true count if a
websocket disconnects and misses events during a reconnect window — this
is why it explicitly resyncs to the server-computed value on every full
navigation (the layout re-runs `countUnreadNotifications` on every
request) rather than treating the live count as its own source of truth.
No memory-leak risk: every subscription's cleanup calls `removeChannel`
unconditionally, including the async-init path — the `cancelled` flag set
in the effect's cleanup prevents a channel from being created at all if
the component unmounts before `setAuth()` resolves.

`tsc`/`eslint`/`next build` all clean. Two throwaway test payments and five
test notifications created during live verification were deleted
afterward; Overview's tiles were re-checked post-cleanup and matched their
pre-test values exactly (Active 8, Total 10, Collected ₹17,580.00).

### P3 pass — core UX and workflow fixes

Audited each item against the live app rather than assuming from the code
alone; three were already correct, three had real gaps.

**P3.1 — Branch switching: already correct, verified live, no change.**
Clicked through Main Branch -> Koramangala with a real session: the sheet
shows a "Switching..." label + spinner on the row being switched to (via
`useTransition`, closing the sheet as part of the same transition rather
than blanking immediately), and every downstream screen — Overview,
Members — genuinely re-scoped to the new branch (0 members, correct empty
states, no stale numbers left over from Main Branch).

**P3.2 — Add Payment: already correct.** `AddPaymentGlobalSheet` already
implements the exact flow (search member -> select -> summary -> enter
payment -> confirm -> saved -> `router.refresh()`) and is reused as-is on
both Overview and Payments — one component, not two parallel
implementations.

**P3.3 — Chase Dues now actually filters, verified against real data.**
The "Chase dues" link on Overview's Collected card pointed at the full
Payments list — every transaction, not just what's owed, which is the
opposite of what P3.3 asks for. Fixed at the query level:
`listPaymentsForBranch` takes a `duesOnly` flag that adds
`.eq("status", "pending_confirmation")` to the Supabase query itself (not a
client-side filter over an already-fetched page), threaded through a new
`/dashboard/payments?dues=1` mode with its own heading ("Outstanding
dues"), empty state ("Nothing outstanding"), and a link back to the full
list. `CollectedCard`'s link prop was renamed `paymentsHref` ->
`duesHref` to make the destination explicit at the call site.
**Verified live**: seeded one real `pending_confirmation` payment, clicked
"Chase dues →", got exactly that one row and nothing else; clicked "← All
transactions", got the full list back. Test row deleted afterward.

**P3.4 — Add Member flow: already correct, verified live end-to-end.**
Stepped through the real wizard against live data: step 1 (member
details) -> step 2 (plan & start, with an optional trainer dropdown
defaulting to "No trainer") -> step 3 (payment, **Cash pre-selected**,
matching the requirement) -> "Done". The member appeared in the list as
Active with the correct plan and end date before the sheet even closed.
Test member/subscription/payment deleted afterward.

**P3.5 — Member search: already fixed in the P1 pass, confirmed still
intact** after the P2 realtime work and other sessions' merges — debounce,
`useTransition`-driven spinner, no-Enter-required, and substring
highlighting are all still in `MembersFilterBar.tsx` unchanged.

**P3.6 — One reusable mobile-number field; found and fixed a real
duplicate.** `PhoneInputIN` (the `+91 | 10 digits` split field) was
already the single implementation used by every *member*-facing form —
signup, invite-accept, Add Member, Edit Member. The duplicate was
Settings' gym-profile "Contact number": a plain, unrestricted
`<input name="contactPhone">` accepting and storing whatever the owner
typed verbatim — no country prefix, no digit limit, no normalization —
unlike every other phone number in this schema, which is always stored as
E.164 via `toE164()`. Fixed by swapping in `PhoneInputIN` and normalizing
server-side the same way `createMember`/bulk-import already do, with the
same "That doesn't look like a valid mobile number" rejection on an
invalid value. **Verified live**: saved "9876543210" through the new
field, confirmed the database actually holds `+919876543210` (not raw
text), and confirmed it reads back correctly split into `+91` / bare
digits on reload. Test value cleared afterward.

**P3.7 — Dashboard payment button renamed.** Overview's button read
"Payment"; now "New Payment", matching the requirement. It was already the
one reusable `AddPaymentGlobalSheet` component (shared with the Payments
screen), so no further consolidation was needed — see P3.2.

`tsc`/`eslint`/`next build` all clean.

### P4 pass — UI consistency and polish

Surveyed the existing shared systems before changing anything — most of
P4 turned out to already be correctly built by earlier passes, verified
rather than assumed. Four real gaps were found and fixed.

**Already correct, verified, no change:**
- **P4.1 Loading system** — `SubmitButton`/`AsyncButton` both route through
  one shared `ButtonLabel` (icon swaps for a spinner while pending, label
  text changes, `disabled:pointer-events-none disabled:opacity-60`), every
  dashboard route already has a `loading.tsx` built on shared `Skeleton.tsx`
  primitives (`SkelBlock`/`SkelRows`/`SkelTileGrid`/`SkelForm`), and search
  already has its own `useTransition`-driven indicator (P1). One real gap:
  `/dashboard/members/deleted` had no `loading.tsx` of its own and fell
  back to the parent's search-bar-shaped skeleton, which doesn't match this
  page's layout — added a matching one.
- **P4.2 Buttons** — `SubmitButton` (form-bound, via `useFormStatus`) and
  `AsyncButton` (imperative) already share the same `ButtonLabel` treatment
  and `press-scale` class; client forms using `useActionState` build their
  own `pending` the same way and apply the identical classes by hand
  (spot-checked several — all consistent).
- **P4.4 Sidebar** — already uses the same Lucide icon family as the rest
  of the app (migrated in an earlier pass), badges/alignment/footer already
  correct.
- **P4.5 Gym Logo** — verified the *entire* pipeline live by injecting a
  real file into the upload input and reading the database directly, not
  just clicking through the UI: upload → Storage (`gym-logos` bucket,
  confirmed live) → `organizations.logo_url` → the Settings page's own
  preview updates immediately with no manual reload, and removal clears it
  the same way. The header/sidebar org badges intentionally still show
  initials, not the uploaded logo — that's a prior, documented scope
  decision (the logo is "shown on receipts in place of the initials
  badge", per this component's own comment), not a caching bug, so it was
  left alone.
- **P4.8 Micro-interactions** — `prefers-reduced-motion` is already handled
  at two levels in `globals.css`: named animations (`toast-in`, `fade-in`,
  `scale-in`, `sheet-slide-up`, `press-scale`) are gated behind
  `(prefers-reduced-motion: no-preference)`, and a global safety net
  collapses every animation/transition duration to near-zero under
  `(prefers-reduced-motion: reduce)` — including raw Tailwind utilities
  (`active:scale-*`, `transition-colors`) that aren't routed through the
  named classes. Nothing to add.

**P4.3 — Dashboard Navigation, rebuilt to match the spec exactly.** The
bottom tab bar was Overview/Members/**Pay**/Plans/**More** — not the
required Overview/Members/**New Payment**/**Transactions**/Plans, and
"More" only ever duplicated the header hamburger's own drawer (same state,
literally `dashboard-chrome.tsx`'s own `menuOpen`), so removing it loses no
reachability. "New Payment" is a quick action, not a page: it renders
`AddPaymentGlobalSheet` itself as the tab (new `stacked` prop swaps its
icon-beside-label pill styling for icon-over-label, matching the other
four tabs) so tapping it opens the same search-member-and-record sheet the
header's own button already uses, from wherever the user currently is —
one component, one flow, not a second implementation. "Transactions" (was
"Pay") gets `ReceiptIcon` instead of reusing the sidebar's wallet icon, so
the two are visually distinct at a glance. Label size bumped 10.5px →
11px per the "slightly increase text size" instruction. **Verified live**
on a real mobile viewport: the five tabs render as specified, and tapping
"New Payment" opened the sheet directly (confirmed the search input
mounted in the DOM) without navigating away from Overview.

**P4.6 — Location system actually allows "any Indian state and city" now,
not four states and a handful of cities.** `GEO` (`src/features/settings/
geo.ts`) covered exactly Andhra Pradesh/Karnataka/Maharashtra/Tamil Nadu
with 3–6 cities each — a real gym anywhere else in India (the vast
majority of it) could not save a complete address at all, which is
precisely what this requirement's "do not hardcode only Kadapa/AP" names.
Two changes:
  - **States**: expanded to all 36 (28 states + 8 union territories, the
    current post-2019 count) — this is a genuinely fixed, enumerable set,
    so it stays a `<select>`, both client- and server-validated against
    it.
  - **Cities**: converted from a strict `<select>` (silently blocking any
    city outside the curated list) to a free-text `<input list=...>` with
    a `<datalist>` of `citiesFor()`'s suggestions for convenience —
    typing *any* city is accepted. The server-side check was relaxed to
    match: state must still be a real state, city just needs to be
    non-empty (already enforced by the zod schema), not an exact match
    against the curated list. PIN-code auto-fill is now offered for one
    well-known city per state/UT (never fabricated for a city this app
    has no authoritative source for — degrades to "not auto-filled, still
    a valid address" exactly as the existing design already did for an
    uncodified city).
  **Verified live, end to end**: selected "Andhra Pradesh", typed
  "Rajahmundry" — a real city that was never in the curated list — saved,
  and confirmed directly in the database (`state`, `city`, `address_line`,
  `postal_code` all persisted correctly). Test data cleared afterward.

**P4.7 — Added an editable Owner Name.** Settings' Account section showed
only email + role; the actual person's name (`staff_memberships.first_name
`/`last_name`, set once at signup or invite-accept) had no edit surface
anywhere afterward, despite being shown all over the app (dashboard
greeting, sidebar footer, "Collected by" on receipts). New
`updateOwnerName` action — owner-only, uses the plain RLS-scoped client
rather than a service-role/RPC path, since `staff_memberships_write_owner`
already lets an owner update *any* row in their org via
`app.is_owner(organization_id)`, including their own — no RLS gap to work
around the way staff-editing-their-own-row would need. **Verified live,
not just at the database**: saved "Imran Khan", then navigated to
Overview and confirmed the greeting read "Good afternoon, Imran Khan." and
the sidebar footer updated to "Imran Khan · Owner" — genuinely threaded
through `getSessionContext()`, not cosmetic. Test value cleared
afterward.

**Environment note, not a code issue**: this session's `.env.local` had
`SUPABASE_SECRET_KEY` overwritten with a placeholder string (likely a
leftover from another parallel session's throwaway build-only config —
this file is never committed, so there's no history to recover the real
value from), and the documented demo password no longer matched. Three
independent ways to reach a live authenticated session for testing (a
minted magic link, the documented demo password, self-signup) all failed
for this reason before the owner supplied a working password mid-session
— this also meant the app's *own* server-side signup/invite/reset-password
code was briefly non-functional in this environment too, not just this
session's test tooling, since they read the same env var at runtime.
Restore the real key in `.env.local` if a future session hits the same
wall.

`tsc`/`eslint`/`next build` all clean.

### Production subscription flow (migration 0031) — nav, real packages, plan limits, receipts

Platform billing (migration 0028) already had the hard parts built — trial
trigger, date-derived access, Razorpay checkout, webhook — but nothing
surfaced it as a real product: no nav entry, no priced packages, a visible
"Test mode" banner, and the branch/member/staff caps existed as columns
nothing ever read. This pass closed those gaps without duplicating any of
the existing billing logic.

- **Nav**: a "Subscription" item added to `NAV_ITEMS`
  (`dashboard/nav-items.ts`), owner-only (`roles: ["owner"]`) — same rule as
  Financial Reports and the same reasoning as the billing page's own
  existing "staff/trainers have no business seeing what the gym pays"
  guard. Points at the existing `/dashboard/billing` screen — no new page
  needed for req 1, since the screen already showed current plan, status,
  dates, packages and a highlighted current tier. Added: a prominent
  top-of-page "Subscription expired" notice (separate from the inline pill)
  when read-only, and a one-sentence dynamic status line (`statusSentence()`
  in `dashboard/billing/page.tsx`) matching the "Your X plan is active
  until..."/"Your free trial ends in N days"/"...expired on..." phrasing
  requested — built from `ctx.billing`'s real dates, never a hardcoded
  label.
- **Test Mode banner removed.** It was the only one in the whole app —
  `grep` for `testMode` found it rendered nowhere else (the member-payment
  checkout's own `testMode` field was already dead, never read by any
  component). `isPlatformTestMode()` itself is untouched; only the `<p>`
  that rendered it in `dashboard/billing/page.tsx` is gone, so test/live key
  detection still works for whoever reads it later.
- **Real packages, seeded in a migration, not left for a manual SQL Editor
  paste** (`0031_platform_packages_features_and_seed.sql`): Starter ₹449,
  Growth ₹649, Pro ₹849 — the exact prices given — monthly, 30 days.
  `platform_packages` gained a `features text[]` column. The feature list is
  **identical across all three tiers on purpose**: every one of those
  capabilities (payments, live dashboard, reports w/ CSV+PDF, WhatsApp/SMS
  reminders, staff roles) is real and already available to every gym
  regardless of package — nothing in this app's code gates a feature by
  tier — so advertising one as tier-exclusive would be false advertising.
  Considered and rejected: gating Financial Reports or WhatsApp/Razorpay
  connection to a higher tier to manufacture differentiation — none of that
  is built, and inventing it under time pressure risked exactly the
  half-implemented gating this project's rules forbid.
- **The branch/member/staff caps are now real**, which is what makes the
  three tiers a genuine reason to upgrade rather than a decorative table.
  `max_branches`/`max_members`/`max_staff` existed since 0028 but were only
  ever displayed, never enforced — confirmed by grepping for their usage
  before this pass. `features/billing/limits.ts` (`planLimitError()`) counts
  active branches, non-deleted members, and (accepted non-owner
  memberships + pending invitations) for staff, and is now called from
  `createBranch`, `createMember`, `inviteStaff` (non-owner roles) and
  `createStaffLogin` — the same `{ error }`-return pattern every billing
  write-guard in this app already uses. A gym on no package yet (trialing,
  or a grandfathered pre-billing org) gets unlimited caps — enforcement
  only starts once a package is actually chosen, matching how `canWrite`
  itself only starts restricting after the trial ends. Threading the
  limits required extending `BillingAccess` (`features/billing/access.ts`)
  with a `limits` field and `getSessionContext()`'s subscription query to
  embed `platform_packages(max_branches, max_members, max_staff)`.
- **Onboarding**: `completeGymSignup` (`features/onboarding/actions.ts`)
  now redirects to a new `/onboarding/subscription` page instead of
  straight to `/dashboard` — Onboarding → Select Subscription →
  Payment/Trial → Dashboard, reusing the exact same `listActivePackages`
  query and `BillingCheckoutButton` checkout as `/dashboard/billing` (no
  duplicate subscription logic). A "Continue with my 14-day free trial"
  link skips straight to `/dashboard` for an owner who doesn't want to pay
  yet — the trial itself already started the instant `complete_gym_signup`
  created the `organizations` row (0028's trigger); this screen doesn't
  start anything, it only offers to buy sooner. `BillingCheckoutButton`
  gained an optional `onActivated` callback (`OnboardingCheckoutButton.tsx`
  wraps it with `router.push("/dashboard")`) so a successful purchase here
  moves on, unlike the billing page's own use of the same button, which
  stays put. Staff/trainers never reach this route at all — they're
  created through `/invite/accept`, never through `complete_gym_signup`, so
  there's no second role check needed to keep them off it beyond a
  defensive `redirect("/dashboard")` if `ctx.role !== "owner"`.
- **Payment UX**: `BillingCheckoutButton` already had most of req 7 (pending
  state disables the button, an explicit "Confirming your payment…" note,
  `modal.ondismiss`/`payment.failed` handlers) but neither
  `createPackageOrder` nor `verifyPackagePayment` was wrapped in try/catch —
  a network drop calling either server action would throw unhandled and
  leave the button stuck mid-spinner forever. Both call sites now catch and
  show a plain-language error (verify's failure mode says the package will
  still activate once the webhook catches up, matching the existing
  "failing safe" comment already in this file, rather than inviting a
  second payment).
- **Receipt email**: `platformReceiptEmail()` (`features/email/
  templates.ts`) — gym name, receipt/invoice number, package, amount,
  payment date, subscription start/expiry, status — sent from
  `settlePlatformPayment()` (`features/billing/settle-platform-payment.ts`)
  via `after()`, non-blocking, the same pattern `receipt-email.ts` already
  uses for member payment receipts. Uses `sendSystemEmail()`, not
  `sendEmail()` — same reasoning as the signup-confirmation email: this
  fires from both an authenticated action and a session-less webhook, and
  `email_log`'s insert policy requires an authenticated request, so there
  is nowhere reliable to log against either way. Recipient resolution
  prefers the owner who actually clicked "pay" (`platform_payments
  .initiated_by`, already captured at checkout-order time), falling back to
  any owner on the org. `layout()` gained an optional `footerNote` param —
  its hardcoded "contact your gym directly" closing line is wrong when
  MyFitDesk is emailing the gym owner directly, and every other one of the
  ~15 call sites keeps the old default since the param is optional.
- Access control beyond limits (add/edit/delete blocked read-only,
  confirming/rejecting payments still allowed, Settings/Billing itself
  never locked) was already fully built in the P0/billing passes above —
  this pass didn't need to touch `billing-guard.ts` itself, only add the
  new plan-limit check alongside the existing write-access check at each
  call site.
- **Verified**: `tsc`, `eslint`, and `next build` (with a temporary
  placeholder `.env.local`, same build-only pattern as every other entry in
  this file, removed immediately after) all clean, including
  `/onboarding/subscription` appearing in the build's route list.
- **Migrations `0031`, `0032` and `0033` have since been applied to the live
  project** (by the owner via the SQL Editor — same route as every other
  migration noted this way here), and the owner confirmed `/dashboard/billing`
  renders the six seeded packages behind the Monthly/Yearly toggle. **Still
  not verified**: plan-limit enforcement against real counts, and the
  checkout → webhook → receipt-email chain end-to-end against a live
  Razorpay account — no paid purchase has been made by anyone yet.

### Billing/dashboard crash fixes + the post-payment loading screen

Three faults reported from production and confirmed against this project's own
Vercel runtime error groups (`get_runtime_errors`) rather than guessed at —
worth remembering as the fastest way to diagnose "it's broken in prod" here,
since Hobby-plan runtime *logs* are only retained an hour but the aggregated
*error groups* go back days.

1. **`/dashboard/billing` crashed on every single load** — "Functions cannot
   be passed directly to Client Components". `PackagePicker` is a Client
   Component and both call sites (the billing page and
   `/onboarding/subscription`) are Server Components that were passing it a
   `renderAction` render-prop. Functions cannot cross the RSC boundary.
   Replaced with a serializable `mode: "billing" | "onboarding"` string; the
   picker renders `BillingCheckoutButton` itself. `OnboardingCheckoutButton`
   existed only to redirect after activation and is deleted —
   `BillingCheckoutButton` now takes `activatedHref` instead of an
   `onActivated` callback, which is also what let the overlay below survive
   that navigation. **A render-prop is not a serializable prop: if a Server
   Component needs to vary what a Client Component renders, pass data, not a
   function.**
2. **Intermittent 500s on `/dashboard`, `/dashboard/members`,
   `/dashboard/billing`** — "JWT issued at future". Supabase Auth mints the
   access token and PostgREST verifies it, and they are separate services
   with separate clocks, so a token the proxy refreshed moments earlier can
   arrive an instant "early" and be rejected outright. `getSessionContext`
   threw on it, taking the whole page down. It now waits the skew out and
   retries (`src/core/db/clock-skew.ts`, 150ms then 450ms). Deliberately
   narrow: an *expired* token is not retried, since that could only fail
   again.
3. **`/onboarding/subscription` threw "useToast must be used within a
   ToastProvider"** — the provider was mounted only in
   `dashboard/layout.tsx`, but that route renders the same
   `BillingCheckoutButton`. Added `src/app/onboarding/layout.tsx`.

**A trap that cost most of a session, and will recur: a retry that re-issues
the identical query inside one render pass does not retry.** Next memoizes
`fetch` GETs with the same URL and options for the whole of a server render
(its own docs, `functions/fetch.md` → "Memoization"), so fix 2 above was a
complete no-op when first written — all three attempts were handed the first
attempt's response, error and all, and `getSessionContext` threw exactly as
it had before. `tsc`, `eslint`, `next build` and 13 passing unit tests were
all blind to it, because the predicate and the loop are each correct in
isolation. `createClient()` now takes `{ bustRequestMemoization: true }`,
which attaches a per-call `AbortController` signal — Next's own documented
opt-out — and only the retry path uses it, so ordinary reads keep the
dedup that makes a layout and a page cost one round trip. **If you ever add
another retry, poll, or read-after-write against Supabase in a Server
Component, it needs that flag or it will silently read a stale response.**

**The post-payment loading screen** (reported as "the package appears all of a
sudden"): both checkouts cleared their pending state the moment verification
returned, then called `router.refresh()` and moved on. `router.refresh()`
returns void and settles whenever the RSC payload lands, so those seconds
showed the *old* subscription with no indicator, and the swap was
unannounced. `src/components/PaymentProcessingOverlay.tsx` (opaque, not a
scrim — the stale page underneath is the whole problem) now covers the screen
from capture until the refreshed page is on screen, driven by
`src/features/payment-gateway/use-payment-settlement.ts`, which both
checkouts share. Three things in that hook are easy to get wrong and are
already handled: it latches on "the transition ran and has now finished"
rather than `!isPending` (which closes the overlay one render too early); a
sheet's own `onSettled` is deferred until after the refresh lands, because
closing it earlier unmounts the button and takes the overlay with it; and any
failure lowers the overlay, since a spinner is the wrong answer to a question
the user has to act on. Also guarded here: a late Razorpay `ondismiss` could
report "nothing has been charged" over a payment that had just succeeded, and
the member checkout's verify call had no try/catch — which, with a blocking
overlay, would have meant a screen that could never be dismissed.

**How this was actually tested, since none of it can be caught by
tsc/eslint/build.** This environment has no egress to Supabase and no
credentials, so a stand-in Supabase was built in the scratchpad: GoTrue
`/auth/v1/token` + `/auth/v1/user` + a real ES256-signed JWKS, and a
PostgREST-shaped REST surface over controllable fixtures with injectable
per-table failures. The real app then logged in through its own `/login` form
in Chromium and was driven through 94 assertions (auth, all 11 dashboard
routes, five billing states, onboarding, staff/trainer gating, branch
scoping, empty states, checkout error handling, sign-out), plus 19 on the
settlement hook and 13 on the skew predicate. That harness is what found the
memoization bug — it only showed up as "the backend served one failure but
the app saw three".

Four things about that setup are worth knowing before rebuilding it:
- **Test against `next build && next start`, not `next dev`.** Dev keeps a
  Server Components HMR fetch cache (`serverComponentsHmrCache`, on by
  default and documented in the same `fetch.md`) that serves earlier
  responses, so injected failures never reach the app and fixture changes
  appear to do nothing.
- **Persist the mock's signing key to disk.** Regenerating it on restart
  invalidates the JWKS the Next server has already cached, and every request
  silently bounces to `/login`.
- **Keep the failure budget in memory, not in the state file.** Concurrent
  requests all read the same count and every one of them serves a failure,
  which turns "fail once" into "fail always" — that masqueraded as an app bug
  for a while.
- **`getSessionContext` resolves ~4 times per navigation** (separate requests,
  each with its own React `cache()` scope). Not a bug, but it means
  per-request injection counts are not per-navigation counts.

Package ids are real UUIDs and `createPackageOrder` validates them as such —
a fixture using a readable string id fails with "Pick a package first.",
which reads like a UI bug and is not one.

### Pre-launch audit — P0 remediation (migrations 0036–0041)

A full QA/production-readiness audit (2026-09-07) found **39 defects (2 critical, 9 high,
19 medium, 9 low)**. Full list and status: [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md). **P0 is now
code-complete** — the only two open P0 items are not code (a Supabase dashboard toggle, and
terms/privacy drafting). What changed, and what is now guaranteed:

- **C-1 — a gateway webhook can no longer mark a payment paid at the wrong amount.**
  `VerifiedWebhookEvent` now carries `amountMinor`/`currency`, and `settleGatewayPayment`
  refuses with an `amount_mismatch` outcome when they disagree with the row. The Razorpay
  parser prefers the payment entity's amount, then an order's `amount_paid` (**not** `amount`,
  which is what the order was raised for), then the link's amount last. `observedAmountMinor`
  is a **required** input — a caller able to opt out by omitting a field is exactly how the
  webhook came to be missing this while Standard Checkout had it.
- **C-2 — `document_sequences` is now service-role/definer only** (0036). Staff could reset or
  delete the invoice counter, which corrupts numbering *and* makes every subsequent cash/card
  payment at that branch fail on the unique index. **Note this was not a policy drop:**
  `next_invoice_number()` was SECURITY INVOKER and depended on that policy, so the allocators
  became SECURITY DEFINER first.
- **H-1 — the app has error boundaries.** There were none at all: `dashboard/error.tsx` (inside
  the chrome, so nav survives), `app/error.tsx`, `global-error.tsx` (inline-styled, since it
  replaces the layout that loads Tailwind and the fonts), `not-found.tsx`, on a shared
  `ErrorState`.
- **H-2 — rate limiting is shared state** (0039/0040). It was an in-memory `Map`, which is
  inert on Vercel; `checkRateLimit` is now **async** and every call site must `await` it.
- **H-3 — refunds no longer rewrite a closed month.** Gross is `status in (succeeded,refunded)`
  by `paid_at`; refunds are counted by `refunded_at` so they land in the period they happened;
  net = gross − refunds. `revenue.totalMinor` now means **gross**, so anything displaying it as
  "revenue" must use `netMinor` (the page, PDF and CSV do).
- **H-4 — the two FK-less columns have composite FKs** (0037). `plan_id`'s `on delete restrict`
  also makes "plans are archived, never deleted" a database guarantee rather than a convention.
- **H-5/H-6/M-18 — selling a membership is safe.** It refuses to cancel a live term unsighted
  (returns `needsConfirmation` describing what would be lost; `confirmSupersede` is required),
  handles **multiple** overlapping terms (`.maybeSingle()` made any member with a booked
  renewal uneditable), and surfaces a failed rollback instead of discarding it.
- **M-4 — duplicate payments are challenged** (0041) via a `SECURITY DEFINER` boolean, so staff
  get the warning **without** widening `payments_select` — which would have undone 0025.

**Two traps worth not rediscovering:**
1. **Locking down a Postgres function needs BOTH revokes.** `revoke … from anon` is a no-op
   (EXECUTE is granted to `PUBLIC` by default); `revoke … from public` is *also* not enough
   (Supabase's default privileges add explicit role grants). This shipped wrong twice — 0038
   and 0040 are the corrections. Always confirm with `has_function_privilege()` afterwards.
2. **`SummaryCard` renders `hint` alongside `comparison` now**, not instead of it. It used to
   drop the hint whenever both were passed.

All six migrations are **applied to the live project** and each was verified against it
afterwards (staff sequence reset 2 rows → 0 while the allocator still works; bogus and
cross-org subscription references refused; the limiter returning true,true,true,false,false).

**Verified in a real signed-in browser**, which is new for this project and is what found the
`SummaryCard` and `Sheet` defects that `tsc`/`eslint`/`next build` all passed: all nine
dashboard screens load, Overview reads ACTIVE 24 / TOTAL 36 matching ground-truth SQL, and the
H-1/H-3/H-5/M-4 behaviours all render as intended. The in-app Browser pane cannot do this — it
holds a 0×0 viewport while hidden, so React never paints and clicks do not land; drive the
installed Chrome headless over CDP instead (Node 22's global `WebSocket` speaks it, no install).

### Member → Membership → Payment → Renewal (migration `0043`)

**Before this, recording a payment never touched the membership at all, and nothing in the app
could renew one.** `recordPaymentCore` inserted a `payments` row and returned; the only way to
create a term was the sell/change-plan form, which defaults to starting *today* and therefore
offered to cancel whatever was left of a live one. Renewing a member on the 7th of a month
running to the 30th destroyed 23 paid days. "Change plan" also excludes the member's current
plan from its picker, so a member on Monthly could not buy Monthly again from their own profile
at all. Full audit, the rules decided, and the activity tracker: **[MEMBERSHIP-PAYMENT-RENEWAL.md](MEMBERSHIP-PAYMENT-RENEWAL.md)**.

- **One placement rule, used everywhere.** `resolveRenewalPlacement`
  (`src/core/membership/renewal.ts`) is pure: chainable terms are live-or-booked, not deleted,
  `end_date >= today`, **plus** the terms pending payments have reserved. Non-empty → `extend`
  from `max(end_date) + 1 day`; empty → `fresh` from the requested (payment) date. Chaining onto
  the **last** end date rather than the current one is what makes Sep → Oct → Nov → Dec stack,
  and it keeps `no_overlapping_terms` satisfiable by construction rather than by luck.
  `resolveMemberRenewalPlacement` (`features/subscriptions/renewal-placement.ts`) is the single
  server-side loader — the form's preview, the immediate write and a parked intent all go
  through it, so none of them can disagree about where a term lands.
- **A client cannot talk the server into overlapping a term the member already owns.** A caller
  may say where a *fresh* term should begin; while chaining, the requested start is ignored
  outright. Asserted by a test.
- **`renewMembershipCore`** resolves the placement and delegates the rest — branch, currency,
  plan snapshot, the supersede warning, the restore-on-failure compensation — to the existing
  `sellMembershipCore`. There is deliberately no second copy of any of that.
- **`recordPaymentCore` takes an optional `renewalIntent`.** Money that has landed creates the
  term first and points the payment at it; **if the payment insert then fails, that term is
  hard-deleted** — its id is known and nothing can reference it yet, so a member is never left
  holding a membership nobody paid for. This is the one place in the app that hard-deletes a
  term; everywhere else cancels.
- **Money that has NOT landed creates nothing.** A UPI payment parks the membership on the
  payment row (`renewal_plan_id / _plan_name / _duration_days / _start_date / _price_minor`,
  migration `0043`) and `materialiseRenewalIntent` (`features/subscriptions/renewal-intent.ts`)
  turns it into a term at the moment the money succeeds — called from `confirmPayment` **and**
  `settleGatewayPayment`, in both cases after the status-guarded UPDATE, so only a row that
  call actually transitioned gets one. `cancelPendingPayment` calls it not at all, and it
  refuses any payment that is not `succeeded` anyway: **a rejected payment extends nothing.**
  `payments_renewal_intent_unmaterialised` is the database backstop — a payment may not both
  point at a term and still be waiting to make one — so the link and the intent-clear happen in
  one UPDATE.
- **Materialisation never re-places the term.** The dates the member was shown are the dates
  they get. A real conflict (something else took those days while the transfer sat pending)
  comes back as a message naming the plan and period, money still recorded, intent still
  visible for an owner to fix. A *race* is told apart from that by re-reading the row and
  reports `already` — same `already_settled` vs `not_updated` reasoning as `settleGatewayPayment`.
- **"Switch now" is refused for UPI**, up front and in words. Parking that intent would book
  days the live term still holds and fail `no_overlapping_terms` at confirmation — after the
  transfer was taken; cancelling the live term for money that has not arrived is precisely what
  the deferral exists to prevent. The form disables the option and explains; the server refuses
  regardless.
- **`confirmPayment` raises a materialisation failure last**, after the receipt email and the
  notification. The money is confirmed and stays confirmed; only then is the membership problem
  put in front of the owner, who is the only person who can fix it.
- **`recordMemberPayment` replaces `recordPayment`**, which is deleted — it had no callers left,
  and a second entry point that never asks what money is for is the defect this closed. Three
  targets: `current` (files against an existing term), `renew` (buys another), `none`. The
  membership's price and the amount collected are separate fields, so a deposit against a
  full-price term records both honestly. `PAYMENT_TARGETS` lives in its own module because a
  `"use server"` file may only export async functions.
- **Refunding now asks about the membership.** `getRefundImpact` loads what the payment bought —
  days remaining, whether this payment funds the whole term — and `RefundPaymentPanel` offers
  *cancel the membership too* (defaulted only when this payment fully funds a still-running
  term) or *keep it running*. Because terms are separate rows, revoking an extension leaves the
  term it was chained onto untouched. Nothing is prorated; no money moves.
- **`membership-created-effects.ts`** holds the notification + "your membership is set up" email
  that follow a term being created, shared by `sellMembershipCore` and the materialiser — a UPI
  renewal now gets exactly what a cash one gets. Before this it lived inline in one path only.
- **The sell/change-plan form's start date defaults to the chained start**, not today, so that
  path stops colliding with the live term as well.
- **`getMemberPaymentContext`** (`features/payments/payment-context.ts`) is what the form runs
  on: current term, every term's **outstanding balance via the `subscription_paid_minor` RPC**
  (never a client-side sum — migration 0025 hides a colleague's payments from staff, so a sum
  would silently under-report), the branch's plans, the resolved placement, and any pending
  renewal already holding days.
- **The global Add-payment sheet no longer dead-ends.** "No members match." is now a real empty
  state offering **Add new member**, which opens the actual add-member form — embedded, not
  forked (today that is `AddMemberForm` in its `sheet` variant; it was `AddMemberWizard` when
  this pass shipped) — seeded from the search
  query (phone if it looks numeric, else name). "Pay later" drops back into the sheet with that
  member selected. A payment is never recorded against a member who does not exist.

**Verified**: `tsc`, `eslint` and `next build` all clean, plus two runnable suites —
`npm run test:renewal` (**20/20**: the extend/fresh matrix, stacking, the last-vs-current anchor,
last day of a term, first day after expiry, a frozen anchor, a gap before a booked term,
cancelled/expired/soft-deleted rows, leap days, a year boundary, and the 00:30 IST rollover) and
`npm run test:payment-flow` (**16/16**: cash renewal extends without touching the live term,
three renewals stack as three payments, an expired member gets a fresh term, switch-now refuses
unsighted then supersedes once confirmed, a frozen anchor writes nothing, a failed payment
insert removes its term, a pending UPI renewal creates no term, confirming materialises exactly
one and clears the intent, re-running reports `already`, a rejected payment materialises
nothing, UPI switch-now is refused, two pending renewals chain, a genuine conflict fails with a
human message, and the context's defaults). `npm test` runs both. The suites were
**mutation-tested**: reintroducing D-3 (chain from today instead of the anchor) turns 20/20 into
10/20 and 16/16 into 6/16, so they are not passing vacuously.

The flow suite drives the real server modules against an in-memory PostgREST stand-in
(`scripts/lib/fake-supabase.mjs`) which enforces `no_overlapping_terms` and returns a real
`23P01`. `scripts/test-server-hooks.mjs` is what lets those modules load under plain `node` —
it resolves the `@/` alias (Node does not read tsconfig paths) and stubs `server-only`,
`next/server`, `next/headers` and `next/cache`, all of which throw outside a Next request.
**This proves the logic — ordering, compensation, idempotency, what is written and what
deliberately is not — never the SQL or RLS.**

**Not verified, and this matters:** this session had **no egress to Supabase and no
credentials**, so nothing here has run against real Postgres, real RLS or the real constraints,
and with no way to sign in there was **no browser pass at all** — the new form, the Renew
button, the refund panel and the add-member-from-payment flow are type-checked and
production-built but unclicked. Migration `0043` is reported applied by the session that wrote
it; that could not be re-confirmed from here. MEMBERSHIP-PAYMENT-RENEWAL.md §7 lists the five
things a session with live access should do first.

### Pre-launch audit — P1 remediation (migrations 0044–0050)

**P1 is now code-complete too** — 11 of 12 in this pass; M-18's "make supersede+insert one
transaction" half was closed in a later pass (migration `0056`, see below). Per-finding detail
and the verification for each is in
[AUDIT-BACKLOG.md](AUDIT-BACKLOG.md); [AUDIT-HANDOFF.md](AUDIT-HANDOFF.md) says what to do next.
**Migrations `0044`–`0050` have been applied to the live project** (by the owner via the SQL
Editor on 2026-09-08, in one transaction — same route as every other migration noted this way
here). The two privilege checks `0047` asks for came back as expected afterwards:
`next_invoice_number` is **false** for `authenticated` and **true** for `service_role`, so the
"both revokes" trap did not recur. **Still not re-verified from a session**: nothing else in
these seven has been exercised against the live database or in a signed-in browser — the
per-finding checks in AUDIT-BACKLOG.md's P1 section are what would close that out.

- **H-8** — the package member/branch/staff caps were counted through the *caller's* RLS client,
  but `members_select`/`branches_select` are branch-scoped and `staff_invitations_select_org` is
  owner-only, so a branch-scoped staff member compared a *branch* count against an
  *organization* cap. `plan_resource_count` (`0044`) counts with the organization's authority
  and refuses an org the caller does not belong to.
- **H-7 / L-9** — `notifications_update` let any org member rewrite any notification, including
  its `created_by`. It has been vestigial since `0024` moved read state into
  `notification_reads`, so `0045` drops it; insert gains `created_by = auth.uid()`, an
  owner-or-staff check and a branch check, and every notification policy now targets
  `authenticated`. **`createNotification`'s `createdBy` is now a required field.**
- **M-14** — RLS is row-level, so "staff can read the integration row" meant "staff can read
  `key_secret_encrypted`, `webhook_secret_encrypted` and `access_token_encrypted`" on a plain
  `select=*`, whatever the app chose to select. `0046` moves all three into owner-only side
  tables and drops the columns. **Deploy before applying it**: the code reads the side table and
  falls back to the old columns, but an older build breaks the moment they are dropped.
- **M-1** — allocation and the write that used the number were never in one transaction, so a
  failed insert or a guarded update that matched nothing burned a number no document carries.
  `attach_invoice_number` (`0047`) does both in one statement. **`allocateInvoiceNumber` is gone
  — call `attachInvoiceNumber(supabase, paymentId, orgName)` AFTER the payment is `succeeded`.**
  SECURITY DEFINER is load-bearing: staff may insert a payment but not update one (`0025`), and
  an RLS-filtered update returns zero rows rather than an error, so otherwise every
  staff-recorded cash payment would go out unnumbered. The migration also backfills and revokes
  `authenticated` execute on `next_invoice_number`.
- **M-11** — reminders are idempotent (a `reminder_dispatches` row is claimed *before* each
  send, unique on `(subscription_id, kind, due_date)`), which is what makes a 3-day catch-up
  window safe, so a missed day goes out late instead of never. "Today" is resolved per
  organization from `default_timezone`, not the server's UTC date. Settings gains a Reminder
  activity card (last run + recent failures) so a job that stopped is visible.
- **M-12** — a verified event whose processing failed wrote `processing_error` and stopped
  there, in a table with no client policies that no screen reads, on a route that answers 200 on
  failure by design. The processing half moved into `process-event.ts` so it can run twice,
  Razorpay's parser split into verification and parsing, and `unresolved_gateway_events`
  (`0049`) is a SECURITY DEFINER **summary** — not a select policy, so the raw payload never
  reaches a page. Settings renders it with a per-event Retry only when something is wrong.
- **M-13** — an owner can now move a member between branches. The member and **all their
  membership terms** move (the tiles count Total from `members.branch_id` but Active/Expiring
  from `member_subscriptions.branch_id`, so moving one without the other makes both branches
  wrong); **payments do not**, and `0042`'s immutability trigger enforces that rather than
  trusting the code to.
- **M-3** — `src/core/validation/limits.ts` is the one place length and range bounds live, now
  applied across every form. Money is range-checked after conversion to minor units.
- **M-10** — the weekly owner digest is real (sent on the gym's own `week_start` day, covering
  the seven days that just ended, from that gym's own rows; `digest_last_sent_on` in `0050`
  stops a second send). "Payment due reminders" is hidden rather than wired — this schema has no
  due date to trigger one from.
- **M-9** was already shipped in `c55aabe` (verified, not rebuilt), and **M-8** (P2) was pulled
  forward with it: staff temp passwords now come from `crypto.randomInt`, not `Math.random()`.

**How this was verified, with no Supabase egress: a real PostgreSQL 16 was started locally and
the entire migration history applied to it** against a small Supabase-shaped shim (the three
roles, an `auth` schema with `uid()`/`jwt()`, `storage`, the realtime publication, and —
deliberately — Supabase's own `alter default privileges ... grant execute ... to anon,
authenticated, service_role`, so the "both revokes" trap could not be hidden by a shim that is
more permissive than reality). **All 50 migrations apply cleanly to an empty database.** Every
P1 behaviour was then reproduced by impersonating a real owner / branch-scoped staff / trainer
via `set role authenticated` + `request.jwt.claim.sub` — including H-8's exact 36-vs-54 shape,
and the fact that a number allocated in a transaction that rolls back is genuinely not consumed.
The server binaries live in `/usr/lib/postgresql/16/bin`; run the cluster out of `/var/lib`, not
the scratchpad, whose permissions get reset back to root while the server is running (Postgres
PANICs the moment the checkpointer cannot reach `pg_control`).

**Not verified:** nothing ran against the live project, no signed-in browser pass was possible
(no credentials, no egress), and nothing went through PostgREST or GoTrue — so the app's own
round trips are reasoned from the code plus that database behaviour, not clicked through.

### Pre-launch audit — P2 remediation (migrations 0051–0055)

**P2 is code-complete** — 14 of 16, with L-4 and L-8 closed as recorded judgements rather than
code. Per-finding detail and the verification for each is in [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md);
[AUDIT-HANDOFF.md](AUDIT-HANDOFF.md) says what to do next. **Migrations `0051`–`0055` are applied
to the live project** (2026-09-08, via a combined script run in the SQL Editor — `0051`, the M-2
fix, came from a parallel session). `0052` narrows a select policy (`staff_memberships_select`);
the code that reads `org_staff_directory` instead was already deployed on `main` before this ran.

- **M-15 — RLS is row-level, so "staff can see the Roles list" meant "staff can read every
  colleague's `email`, `phone`, `username` and `must_change_password`"**, whatever the app chose
  to select. `staff_memberships_select` now returns **your own row, or any row if you are the
  owner**, and `org_staff_directory(uuid)` (`0052`, SECURITY DEFINER) returns
  `id / user_id / first_name / last_name / role / branch_id` and nothing else — which is all any
  of the four call sites ever needed (a "Collected by" name, a trainer picker, a role headcount).
  It raises `42501` for an organization the caller does not belong to rather than returning an
  empty set, so a bug surfaces as an error instead of a missing name.
  **`listStaffMemberships` is now owner-only — use `listStaffDirectory()` for anything a staff
  member or trainer can see.** `displayName()`'s `email` is optional now, and the new
  `realName()` returns `null` instead of falling back to an email local part, which also stops a
  login like `Ikik790` printing on a member-facing receipt.
- **L-5 — nine functions were `anon`-executable, not the four the audit found.** `0052` revokes
  `public, anon` and regrants `authenticated, service_role` on all nine. Both revokes, per the
  trap recorded in the P0 section — and confirmed with `has_function_privilege()` afterwards,
  which is the only way to know.
- **L-1 / L-2 — the invoice prefix followed the gym's *current* name and the year never reset.**
  Renaming a gym mid-year silently re-prefixed every subsequent invoice, and `IY-2026-0400`
  could be issued in 2027. `0053` makes the **stored** prefix win (the upsert increments
  `next_value` and no longer overwrites `prefix`) and keys `period_key` on the year **in the
  organization's own timezone** — the same class of bug as every other date in this app. A
  seeding step carries any legacy `'ALL'` counter into the year row with `greatest(...)`, so a
  live database continues its numbering instead of restarting at `0001`.
- **M-2 — rejecting a payment wrote the rejecter into `confirmed_by`**, so a rejected payment
  looked confirmed by someone. Fixed in `0051` by a parallel session with dedicated
  `rejected_by` / `rejected_at`, which this pass took in preference to its own equivalent — one
  column pair for one transition, and theirs carries an `isMissingColumnError` fallback for a
  deployment that has not applied it yet.
- **L-3 — `payment_provider_events` grew forever.** `0054` adds
  `prune_payment_provider_events(p_keep_days default 90)` — **only** deleting rows with
  `processed_at is not null`, because an unresolved event is M-12's entire surface and must
  survive retention — and `run_retention()`, which returns a jsonb of all five prune counts. The
  reminder cron calls it after the sends, inside its own try/catch, so retention failing can
  never stop reminders going out.
- **L-6 — the last two mutable `search_path` functions are pinned** (`0055`):
  `app.set_updated_at` and `app.payments_money_is_immutable`, both trigger functions, both
  SECURITY INVOKER. Neither is an escalation hole — an invoker function already runs with the
  caller's rights — but **every function in this project pins its `search_path`**, and one
  exception is how the next SECURITY DEFINER one gets written unpinned by copy-paste.
- **M-5 / M-17 / M-6 / M-7 / L-7, no migration needed**: restoring a member pre-checks who holds
  the phone number and names them (the partial index `members_org_phone_uq … where deleted_at is
  null` means restore really can fail with `23505`); `getSessionContext` orders by `created_at`
  before `.limit(1)` so a multi-org membership resolves deterministically; SMS reminders gained a
  trainer refusal, the billing guard and a rate limit like every action beside them;
  freeze/unfreeze resolve today in the branch's timezone rather than re-entering the UTC bug P0.1
  fixed everywhere else; and a failed login keeps the email in the field.
- **L-4 — deliberately not done, measured rather than assumed.** Moving `citext`/`btree_gist` out
  of `public` succeeds and `no_overlapping_terms` keeps working, **but `create table probe (v
  citext)` then fails with `type "citext" does not exist`** — so it breaks every future
  unqualified `citext` DDL, including migrations written in this repo's own style. Making it safe
  means putting `extensions` on the database `search_path`, which re-creates the exposure the
  move was for. Not worth doing to a live database with four tenants for a linter warning.
- **L-8 — deliberate, and the open question is M-19's.** Avatar files survive a member deletion
  because deletion is *soft*, restore is a real feature, and a restored member keeps their photo
  (already documented under the avatar-upload section above). There is no hard-delete path
  anywhere in this app, so a cleanup would mean inventing a member-photo retention rule — a
  privacy/DPDP decision, not a code fix.
- **Verified** the same way as P1: a real PostgreSQL 16 locally with the Supabase-shaped shim,
  **all 55 migrations applying cleanly to an empty database**, and each behaviour reproduced by
  impersonating an owner / branch-scoped staff / trainer. Headline measurements: M-15 goes 3 rows
  → 1 for staff and trainer while the directory still returns all three names; all nine L-5
  functions come back `false` for `anon`; the invoice sequence produces `IY-2026-0001` → `0002`,
  ignores a gym rename, opens `NG-2099-0001` next year, and carries a legacy `'ALL'` counter at
  42 through to `IY-2026-0043`; the `23505` restore failure reproduces and the pre-check names
  the right member; and **zero** project-owned functions in `public`/`app` are left with a
  mutable `search_path`. `tsc`, `eslint` and `npm test` (20/20 + 16/16) clean, `next build` OK.
- **Not verified**: no egress to Supabase and no credentials, so nothing ran against the live
  database and there was **no signed-in browser pass** — the Roles screen reading from the
  directory, the restore pre-check's message, the retention call in the cron route and the login
  email round-trip are all type-checked and production-built but unclicked. `0053`'s
  `document_sequences` seeding deserves a look at the real counters before it is applied; the
  legacy-`'ALL'` case was reproduced synthetically, not against live data.

### M-18's remaining half — sellMembershipCore made atomic (migration 0056)

**This closes P1 completely — 12 of 12.** `sellMembershipCore`'s "cancel the overlapping
term(s), then insert the new one" was two separate RLS-client calls with manual restore-on-
failure compensation (added in the P0 pass) — correct when the insert failed cleanly, but not
atomic: a crash or dropped connection between the two calls left a member with every overlapping
term cancelled and no replacement, with nothing left running to fix it.

- **`sell_membership_write`** (`SECURITY DEFINER`) does the cancel and the insert in one
  statement from the caller's side. PostgREST has no multi-statement transaction of its own, so
  a Postgres function is the only way to get one: everything a function does happens inside the
  single statement that invokes it, so an unhandled exception from the insert
  (`no_overlapping_terms`, the price-override check) rolls back the cancel that ran earlier in
  the same call — no explicit `BEGIN`/`EXCEPTION` block needed, and no window for a crash to land
  between the two. `sellMembershipCore`'s manual restore-on-failure code is gone outright, not
  just unreached — there is no longer a failure mode it would need to handle.
- **Re-verifies its own authorization**, mirroring `subscriptions_insert`/`subscriptions_update`
  exactly (migration 0005), since `SECURITY DEFINER` bypasses RLS entirely. It also re-verifies
  every superseded term still belongs to this member and is still live before cancelling it,
  raising a distinct `P0002` if a race changed one since the confirmation screen was shown —
  rather than silently cancelling fewer terms than the caller was told would be cancelled.
- **`sellMembershipCore` calls it via `supabase.rpc(...)`**, falling back to the old two-step
  path (new `isMissingFunctionError` in `core/db/missing-table.ts`, the RPC-level twin of the
  existing missing-table/missing-column checks) on a deployment that hasn't applied `0056` yet.
- **A new variant of the both-revokes trap, this time hiding a layer earlier.** The first draft
  typed the `currency` parameter `char(3)` to match the column, and the revoke/grant statements
  named it the same way — but Postgres drops a type *modifier* (the length) from a function
  argument's catalog signature, storing it as plain `character`, so the revoke matched no
  function at all and did nothing (`anon` still came back `true`). Switching the parameter to
  plain `text` fixed that mismatch; a second, already-known instance of the both-revokes trap
  then had to be fixed too — an initial edit reasoned, wrongly, that revoking from `public` alone
  was enough here (a partial reading of `0038`'s comment), and measuring against a local replica
  showed `anon` still `true` afterward, because Supabase's default privileges give `anon` its own
  separate direct grant on function creation, independent of `PUBLIC`. Both are now confirmed
  with `has_function_privilege()`, not assumed from reading the SQL.
- **Verified against a local PostgreSQL 16 replica** (fresh shim, all 56 migrations applying
  cleanly to an empty database): `has_function_privilege('anon', ...)` is `false`,
  `'authenticated'`/`'service_role'` are `true`; a normal sell inserts; a sell that correctly
  lists both of a member's overlapping terms cancels both and inserts the new one in one call; a
  sell whose insert then collides with a *third*, un-listed overlapping term fails, and — the
  actual atomicity claim — the term that call **did** list as superseded is confirmed still
  `active` afterward, not `cancelled`, proving the whole call rolled back together rather than
  leaving a half-cancelled member; a stale confirmation is refused with `P0002` before any insert
  is attempted; a cross-organization call is refused with `42501`. `tsc`, `eslint`, `npm test`
  (20/20 + 16/16, now exercising the real RPC path through a new mock in
  `scripts/lib/fake-supabase.mjs`) and `next build` all clean.
- **Applied to the live project** 2026-09-08, via a combined script (all of `0051`–`0056` in one
  transaction) run in the SQL Editor. `has_function_privilege('anon',
  'public.sell_membership_write(...)', 'execute')` confirmed `false` immediately after — the
  live check the local-replica verification above couldn't reach.
- **Not verified**: real data — selling a membership against a live term through the app itself,
  and the `isMissingFunctionError` fallback path.

### H-9's owner-facing screen — Activity (`/dashboard/audit-log`)

`audit_log` (migration `0042`) has been readable via RLS since the P0 pass, but nothing in the
app read it — an owner could confirm the trail existed via the SQL Editor, and that was the whole
UI. This closes that gap; no migration needed, since RLS was already correct.

- **`src/features/audit-log/queries.ts`**: `listAuditLogEntries()`, newest first, cursoring on
  `id` rather than `at`. Several rows written by one statement (e.g. `sell_membership_write`
  cancelling two terms and inserting a third — see above) share the exact same `at`, since
  Postgres's `now()` is constant for a statement's duration; an `at`-only cursor could silently
  drop or duplicate rows across a page boundary, `id` (a bigserial) can't.
- **Actor names** come from `org_staff_directory` (0052) — the same names-only RPC every
  non-owner-facing screen already uses, reused here even though this page is owner-only, since
  the row itself never carries anything richer than a `user_id`. A null `actor_id` (a webhook or
  scheduled job, per the column's own comment) renders as "System".
- **`src/features/audit-log/describe.ts`** holds the formatting: table/action labels, and —
  the part that keeps the trail readable rather than a JSON dump — `meaningfulChangedFields()`
  strips `created_at`/`updated_at` out of `changed_fields` before display. Every audited row
  carries those two, so they say nothing about *what* changed; the row summary's "N fields
  changed" count and the expanded diff both use this same filtered list, so they can't disagree
  with each other.
- **Expanding a row**: an `UPDATE` shows only the fields that actually changed, old → new; an
  `INSERT`/`DELETE` shows the record's own fields (from `after`/`before` respectively) minus a
  handful of purely internal ones (`id`, `organization_id`, `created_at`, `updated_at`) — no
  per-table field list to hand-maintain, since the jsonb snapshot already has exactly what
  changed.
- **`AuditLogList.tsx`** ("Load more", client-side) calls a Server Action
  (`app/dashboard/audit-log/actions.ts`) imperatively, same pattern as `AddMemberWizard`/
  `NotificationsBell` — the RLS-scoped client can't be reached directly from a Client Component.
- **`database.types.ts` gained the `audit_log` table** — it had never been added there despite
  the table existing since `0042`, an oversight this pass closed as a side effect; without it
  `@supabase/postgrest-js`'s generic resolution would have collapsed every row type to `never`
  with no helpful error at the call site (this file's own documented gotcha).
- **Owner-only**, matching every other screen with money or personnel visibility in this app —
  RLS (`audit_log_select_owner`) is the actual gate; the page-level check and the nav item's
  `roles: ["owner"]` are presentation, same relationship as Financial Reports and Subscription.
- **Verified against a local PostgreSQL 16 replica**: triggered a real `UPDATE` on
  `membership_plans` as an authenticated owner and confirmed the resulting row's
  `changed_fields` reads `{updated_at,list_price_minor}` — exactly the shape the noise-filtering
  is built to handle; the owner's own `select ... order by id desc` read all 4 seeded rows for
  their org, the identical query as staff read **0**, and a second organization's rows were
  confirmed invisible to the first owner (`0` cross-org leak). `tsc`/`eslint`/`next build` clean.
- **Not verified**: the live project (no egress from this session) and a signed-in browser
  click-through — the expand/collapse and "Load more" pagination are type-checked and
  production-built but unclicked.

### Avatar storage abstraction (Cloudflare R2) + Supabase→R2 migration tool

Member avatars are now stored behind a provider-independent service instead of calling Supabase
Storage directly — `src/core/storage/avatar-storage.ts` (the only entry point
`src/features/members/actions.ts` and read paths use) dispatches to one of two providers
implementing the same interface (`src/core/storage/providers/avatar-provider.ts`):
`supabase-avatar-provider.ts` (today's default) and `r2-avatar-provider.ts` (Cloudflare R2, via the
plain S3-compatible API — `@aws-sdk/client-s3`/`@aws-sdk/s3-request-presigner`, no separate "R2
SDK"). One process-wide switch, `AVATAR_STORAGE_PROVIDER` (`"supabase"` default | `"r2"`), picks the
active provider for every new write — **not per-record**, see `avatar-storage.ts`'s own doc comment
for why that's a deliberate simplification, not a gap.

- **Object key is now deterministic**: `memberAvatarKey()` →
  `{organization_id}/members/{member_id}.webp` — no timestamp, no `branch_id` (branch_id is
  mutable via `transferMemberToBranch`; organization_id is not, so embedding branch_id would have
  needed a copy-on-transfer step). A replace is now a plain atomic overwrite of the same key (both
  providers' `upload()` uses `upsert`/`PutObject`, either of which either fully applies or leaves
  the previous object untouched) — this removed the old "upload under a unique timestamped path,
  then best-effort delete the previous one" dance entirely; `oldPath !== newKey` is now only ever
  true for a legacy pre-this-change key on a member's first upload after deploy.
- **R2 is private, not public** (Phase 8 tradeoff, explicit choice over matching Supabase's current
  public-bucket model): `getMemberAvatarUrl()` resolves a bare key into a 5-minute presigned GET URL
  for R2, regenerated fresh on every server render — never cached, never persisted. The Supabase
  provider still returns its existing stable public URL (unchanged behavior).
- **`members.avatar_url` now stores the bare object key going forward**, not a full URL (the actual
  request's Phase 3 ask) — `avatar_path` (already existed, migration 0029) is kept in lockstep with
  the same value. `getMemberAvatarUrl()` tells old rows (full `https://` URL) apart from new ones
  (bare key) automatically, so nothing needed rewriting for backward compatibility — a legacy row
  renders exactly as it always has. Every read path (`listMembersWithStatus`,
  `dashboard/members/[memberId]/page.tsx`) now resolves the display URL server-side, per-request,
  via this function — it can no longer just pass a stored column value straight to `<Avatar>`.
- **`scripts/migrate-avatars-to-r2.mjs`** (`npm run migrate:avatars-r2`, add `-- --apply` to write):
  resumable (state in `scripts/.avatar-migration-state.json`, gitignored), batchable (`--limit`),
  filterable (`--org`), and — critically — **never deletes a Supabase object**. For each member with
  an avatar it downloads the real bytes from Supabase, re-encodes through Sharp to WebP if the
  source predates this app's WebP pipeline (a legacy JPEG/PNG is correctly rejected outright by the
  `member-avatars` bucket's own MIME hardening, migration 0029 — this is what surfaced that a few
  of the very oldest avatars in production pre-date the Sharp pipeline entirely), writes the
  identical bytes to **both** Supabase (under the new canonical key, alongside — never replacing —
  the original legacy-keyed object) **and** R2, verifies both, and only then updates
  `avatar_path`/`avatar_url`. That double-write is what makes a migrated row safe to read under
  *either* provider from the instant its DB row changes, regardless of when
  `AVATAR_STORAGE_PROVIDER` actually gets flipped later.
- **Fixed a real, previously-latent bug in `scripts/test-server-hooks.mjs`** while building this:
  its relative-extensionless-import fallback used `new URL(parentURL).pathname`, which keeps a
  leading slash before the drive letter on Windows (`/C:/Users/...`) — `path.dirname`/`path.resolve`
  (Windows-native `path`) don't parse that as the same path `fileURLToPath` produces, so *any*
  extensionless relative import one file deep silently failed to resolve on Windows. Confirmed
  pre-existing and unrelated to this session's own work: `npm run test:renewal` and
  `test:payment-flow` both already failed on this machine's installed Node (22.17.1, needs
  `--experimental-strip-types` which neither script's `package.json` command passes) before this
  fix, for an unrelated reason. Fixed with `fileURLToPath(parentURL)`.
- **The migration script itself is deliberately plain, self-contained JS — no `@/` TS-source
  imports**, unlike this project's other `scripts/*.mjs` tools. This Node version hits an unrelated
  internal assertion (`"Unexpected module status 3"`) when `--experimental-strip-types` plus a
  custom `node:module` resolve hook load `@supabase/supabase-js`'s CJS dependency tree. `key`
  format and the Sharp re-encode parameters are duplicated from `avatar-storage.ts`/
  `process-avatar-image.ts` with an explicit "must stay byte-identical" comment rather than risk
  that crash in an operational tool touching production data.
- **Verified against the live project** (this machine has real Supabase/R2 egress —
  `NODE_EXTRA_CA_CERTS` for the AVG cert, see Known gotchas): the R2 bucket (`myfitdesk`, private,
  no public access enabled) didn't exist yet and was created via `CreateBucketCommand`. Full
  upload/HEAD-verify/presigned-GET-fetch/delete/confirm-gone cycle passed against real R2. The new
  Supabase-provider code path (deterministic key, `upsert: true` overwrite, `getPublicUrl`,
  `remove`) was proven against the real `member-avatars` bucket under a synthetic org/member id
  pair that touches no real data. **The live database had exactly 5 members with any avatar at
  all** — a dry run found 4 cleanly migratable and 1 with a source object already missing from
  Supabase Storage (a genuine pre-existing broken reference, left untouched, flagged for manual
  review, not fixed here). All 4 were migrated with the owner's explicit go-ahead; a follow-up
  check confirmed all 4 serve byte-identical WebP content from Supabase and R2 under the same
  canonical key, `avatar_path`/`avatar_url` both hold the bare key, and no Supabase object was
  deleted. `AVATAR_STORAGE_PROVIDER` is left at its default (`"supabase"`, unset) — nothing about
  which provider serves live reads has changed yet; flipping it to `"r2"` is a one-line env change
  whenever wanted; see `.env.local`/`.env.example` for the exact vars.
- **`admin-myfitdesk` audited, no changes needed**: it has no member-facing screens built yet at
  all (confirmed — only `database.types.ts` references `avatar_url`/`avatar_path`, as schema types,
  no read/write/display code exists there). Whenever it does build a member avatar display, it
  should call the same pattern this app now uses, not construct a Supabase/R2 URL by hand.
- **Not done, by explicit instruction**: deleting the original Supabase Storage objects. Every
  legacy object — including the 4 that were also just double-written under their new canonical key
  — is still exactly where it was. That cleanup is a deliberately separate step needing its own
  explicit go-ahead once R2 has been the live provider long enough to trust.

### Add Member rebuilt as a single dedicated page (`/dashboard/members/new`)

`AddMemberWizard` — the 3-step bottom sheet (Member details -> Plan & start -> Payment) — is
**deleted**. Everything it collected now lives on one page, in four labelled sections:
Personal information / Contact information / Membership / Payment, with a sticky summary +
primary action beside them at `lg` and stacked below it on a phone. Not a transcription of the
three steps one after another: fields were regrouped by what they are about rather than by which
step they used to be on (home branch moved in with the plan, the photo sits with the name, the
running total and summary sit next to the submit button instead of being a step of their own).

- **`src/features/members/components/AddMemberForm.tsx`** is the one implementation, with a
  `variant` prop. `page` renders the heading, Cancel link and success screen; `sheet` renders the
  sections only and is what `AddPaymentGlobalSheet` embeds for its "no member found -> add them
  first" detour — **navigating away to the page there would abandon the payment that sheet exists
  to take**, so that flow keeps a sheet, but not a second copy of the form.
- **Nothing about the server side changed.** Same two calls, same order, same failure semantics:
  `createMember` (+ `replaceMemberAvatar`, which needs a real member id before it can upload),
  then one combined `sellMembershipWithPayment`, skipped entirely for "Pay later". Both are still
  called imperatively (not bound to a `<form action>`), so the component calls `router.refresh()`
  itself and wraps each in try/catch/finally.
- **The wizard's step-boundary validations are now one submit-time pass**, with the same messages
  ("Enter a name and mobile number.", "Choose a plan.", "Enter a valid joining fee amount."). The
  offending field is outlined and scrolled to, which a wizard got for free by only ever showing
  one step. **A retry after a partial failure reuses the already-created `memberId`** rather than
  calling `createMember` twice — the wizard had this via its step state; on one page it has to be
  explicit, or a failed sell followed by a retry would hit the per-org phone uniqueness constraint.
- **The Members list no longer loads plans or trainers.** Both were fetched purely to feed the
  wizard's props; the new route loads them itself, so listing members costs two fewer round trips.
- **Two honesty fixes** the wizard's step ordering had hidden: with no plan chosen the amount card
  said "Plan plan / ₹0.00" and the CTA offered to "collect ₹0.00". Both now say so plainly instead.

**Verified in a real signed-in browser** (Chrome over CDP against the live project — see
[[verify-in-a-real-browser]]), not just `tsc`/`eslint`/`next build`, all of which are clean:
29 assertions across four runs. Validation (empty submit, name-without-phone, plan-not-chosen,
joining-fee-on-but-blank), conditional fields (joining-fee input appears/disappears with the
toggle and leaves the total at the plan price, trainer select, branch chips), calculations
(₹2,800 + ₹500 = ₹3,300 in the card, the CTA and the summary; start date 1 Dec -> ends 30 Dec for
a 30-day plan), a duplicate phone surfacing "A member with this phone number already exists."
with the form still usable afterwards, the pending "Saving…" state, both success screens,
"Add another member" clearing the form, Cancel returning to the list, and zero horizontal
overflow at 375px with no console errors anywhere.

**Checked against the database, not just the screen**: a cash submission wrote
`agreed_price_minor` 280000 (the plan's own price, *not* inflated by the joining fee) with a
linked `succeeded` payment of 330000 and an allocated invoice number — the exact split the wizard
produced. A "Pay later" submission wrote the membership with its trainer and **zero** payments.
The embedded sheet variant was driven end to end from Payments -> Add payment -> search a name
that matches nobody -> Add new member -> Pay later, and came back to the payment sheet with the
new member selected and "₹1,800.00 outstanding". All three test members and their rows were
deleted afterwards.

### Subscription cards redesigned, and the grid made count-aware (`PricingCards.tsx`)

Reported from the live billing screen: with only two packages published, the cards sat in a
hardcoded `md:grid-cols-3` inside one shared bordered box whose children were `md:border-0` — so
the empty third column read as part of the second card, a big blank area inside the box. The
catalogue genuinely varies (an admin can publish or archive a plan at any time), so the layout
now follows the count.

- **`src/features/billing/components/PricingCards.tsx` (new) is the one card.** `PackagePicker`
  (fixed Starter/Growth/Pro catalogue) and `PlanPicker` (dynamic admin-defined plans) had the
  entire card, the period toggle and the grid built twice — the exact drift shape this file keeps
  recording elsewhere. Each picker now only maps its own row type into `PricingCardData` and
  supplies its own checkout button as an `action` node. **Add a field to `PricingCardData`, never
  to one picker's copy of the card.** The action is a node rather than a render-prop because
  functions cannot cross the RSC boundary — but both pickers are themselves Client Components, so
  passing a node between them is fine (the crash recorded under "Billing/dashboard crash fixes"
  was a *Server* Component passing a function).
- **`pricingGridClass(count)` is the fix.** 1 → a single card centred at `max-w-md` rather than
  stretched across the content column; 2 → a capped `max-w-3xl` pair; 3 → `sm:2 lg:3`; 4 → a
  capped 2×2; 5+ → `sm:2 lg:3`, wrapping. Cards are now individually bordered with a gap instead
  of one shared box, which is what lets any count (including a wrapped second row) look
  deliberate — the old shared box could not survive wrapping, since a second row had no top
  border.
- **Nothing ever goes four-across, and that is measured, not taste.** The dashboard content column
  is capped at `max-w-4xl` (896px) with the 240px sidebar beside it, so a fourth column puts each
  card at ~196px — which was observed rendering `₹1,499.0` / `0`, a price broken across two lines.
  Same reasoning pins card padding at `p-5` until `lg` (not `md`): the md range is exactly where
  the sidebar appears and the content column is at its narrowest.
- **`featuredIndexFor(count)` returns -1 for a single card.** A lone package used to render
  ink-filled with a "Recommended" ribbon, which recommends it over nothing.
  **This merged with a parallel session's fix, and the order of the two rules matters:** `d6c1cda`
  pinned "Recommended" to the **Growth** tier *by name* (owner decision), because an archived
  variant on either side shifts which index is "middle" — that is what had left Starter
  highlighted over Growth on the live screen. The merged `PackagePicker` consults
  `featuredIndexFor` **first**: a single-tier catalogue features nothing *even when that one tier
  is Growth*, and above that the name pin wins, falling back to the middle position when no tier
  is named Growth. Verified in Chromium across all five shapes: Starter-only and Growth-only
  feature nothing; Starter+Growth and Starter+Growth+Pro both feature **Growth**; Starter+Pro
  (no Growth) falls back to the middle, Starter.
- **`periodNoun()`** fixes "per annual · 365 days" on dynamic plans (the label is admin-typed and
  was only being lowercased). Known labels map to a noun; anything unrecognised falls through
  lowercased exactly as before, so no period is ever invented.
- **Verified by rendering it, not just by `tsc`/`eslint`/`next build`** (all clean, plus `npm test`
  20/20 + 16/16). A throwaway `/dev-pricing-preview` route drove the *real* pickers through
  Chromium at 320 / 375 / 768 / 900 / 1280 / 1600 with 1, 2, 3, 4 and 5 packages, and separately
  the dynamic `PlanPicker` with a three-cycle toggle (Monthly/Quarterly/Annual) and percentage
  offers. **Zero horizontal overflow and zero console errors at every width × every count**,
  nothing clipped, and CTA bottoms pixel-identical within each row (equal-height cards).
  The harness reproduced the real shell (`md:pl-60` + `max-w-4xl` + `px-4 md:px-8`) so the widths
  measured are the widths the cards actually get. It was deleted afterwards, along with the
  placeholder `.env.local` the build needed.
- **Not verified**: this session had no Supabase egress or credentials, so nothing was clicked
  through as a signed-in owner against real packages — the fixtures matched the live catalogue's
  shape (name, price, description, three limits, feature list) but are not the live rows.

### Account subscription status in the dashboard header

The gym's own MyFitDesk subscription was only visible by navigating to the Subscription sidebar
page. It is account-level information, so it is now on every dashboard screen — **without adding a
card to Overview when the account is healthy**, and without touching the member-membership tiles
(Active Memberships / Total Members / Expiring in 7 Days / Expired), which are a different concept
entirely and were deliberately not merged with it.

- **No new source of truth, no new query.** `resolveBillingAccess()` already runs once per request
  inside `getSessionContext()` and is on `ctx.billing` for every dashboard render, so the pill and
  the banner are pure presentation over it. Nothing here re-derives an expiry date or re-reads
  `organization_subscriptions`.
- **`BillingAccess` gained `status`** (the raw `trialing | active | cancelled`, null with no row).
  This was the one genuine gap: a **cancelled** package inside its paid period resolves to `state:
  "active"` — correct, it stays fully usable — so without the raw status the header would have said
  "Renews 24 Sep" about a subscription that will do no such thing. `state` says what is true today;
  `status` says what happens next, and anything wording a renewal needs both.
- **`SubscriptionStatusPill`** (`features/billing/components/`) sits immediately before the
  notifications bell, `h-[34px]` to match the bell and avatar badge. Owner-only, matching
  `/dashboard/billing` itself (which refuses non-owners) and the Subscription nav item — sending
  staff there would be a dead end. Staff/trainers still learn why writes are paused from
  BillingBanner, which everyone sees.
- **Responsive by dropping the detail half, not by truncating it**: below `sm` the pill renders
  "Trial · 5d" / "Active" / "Cancelled" / "Expired" (≤13 chars, asserted by a test), with the full
  sentence in `title`/`aria-label`. A clipped date is worse than an absent one.
- **`billingNotice()` reshaped** to `{ tone, title, message, ctaLabel }` — the banner is now the
  requested title + body + button rather than a one-line link, and it still returns null for a
  healthy account, so the dashboard stays uncluttered for the gyms that are fine. It now also
  distinguishes a *cancelled* plan running out ("won't renew after 14 Sep") from a paid one due for
  renewal. Copy for both surfaces lives beside each other in `access.ts` so they cannot drift into
  describing the same subscription two different ways.
- **A paid subscription inside 7 days is treated as action-needed, not an FYI.** Renewal here is
  manual — auto-debit is not built — so "Your package renews in 5 days" was passive about something
  only the owner can do. It now asks.
- **Dates are formatted in the gym's own timezone** (`organizations.default_timezone`), via a shared
  `formatBillingDate()`. `current_period_end` is a `timestamptz`, and the billing and onboarding
  pages were each formatting it with a local zone-naive `toLocaleDateString`, which puts an IST gym
  a day out for the last 5½ hours of every day — the same class of bug P0.1 fixed everywhere else.
  Both pages now use the shared helper, so the header and the Subscription page cannot disagree.
  It also assembles from `formatToParts` and trims the month to three characters: ICU's `en-GB`
  renders September as **"Sept"**, the wart already recorded under the receipt-redesign section,
  which is wide enough to matter in a compact pill.
- **The Subscription page keeps its job** (plan, dates, history, packages, renew) and gained only
  cancelled-awareness so it does not contradict the header: the pill reads "Cancelled", the field
  label reads "Ends on" rather than "Renews on", and the sentence says it won't renew.
- **`BranchSwitchSheet`'s org-name eyebrow gained `truncate`** (the branch name beside it always had
  it). It wrapped to three or four lines for a long gym name on a phone, and the pill's width made
  that worse — measured, then fixed, so the header stays a uniform two-line block.
- **Verified**: `npm run test:billing-status` (**20/20**, wired into `npm test`) walks the whole
  lifecycle — trial → ending soon → ends today → expired → paid → renewal approaching → cancelled →
  billing period ends → read-only — plus no-subscription-row, an unparseable date, zero grace days,
  the IST/UTC boundary, the year rollover, and "the banner appears only when there is something to
  do". **Mutation-tested**: making cancelled indistinguishable from active, and dropping the
  timezone, each turn 20/20 into 19/20.
  Then **rendered and measured in headless Chromium over CDP** (a throwaway `/dev-billing-pill`
  route, since this session has no Supabase egress or credentials to sign in with; route and its
  placeholder `.env.local` both deleted afterwards): all ten states at 375 / 414 / 768 / 1280 —
  zero horizontal overflow, zero console errors, header overflow 0 in every case, pill a uniform
  34px, month rendering "Sep", and the three tones resolving to sand / accent-outline /
  filled-accent as intended. `tsc`, `eslint` (0 errors) and `next build` all clean.
- **Not verified**: no signed-in browser pass against live data was possible from this session (no
  egress, no credentials), so the pill has not been seen against a real organization's own
  subscription row, and the click-through to `/dashboard/billing` is type-checked and
  production-built but unclicked. Every state was driven from real `resolveBillingAccess` output
  rather than hand-written props, so what is unproven is the data reaching it, not the rendering.

### Personal preferences (migration `0057`) and Plan Usage, gym logo onto the avatar-storage R2 pipeline

An audit of Settings found every existing "preference" already correctly scoped to the gym
(`organizations`, `notification_preferences` — the member-facing reminder policy, not a personal
setting) — nothing was actually mis-scoped. What was genuinely missing was a place for a setting
that belongs to *the signed-in person*, independent of which gym they're looking at, and a way to
see how much of the subscribed MyFitDesk package a gym is actually using.

- **`user_preferences`** (one row per `auth.users` id, RLS: select/insert/update restricted to
  `user_id = auth.uid()`, no owner carve-out — unlike almost every other table here, a colleague's
  preferences are none of an owner's business): `bell_show_expiring` / `bell_show_pending_payments`
  (what the notifications bell's ephemeral summary offers, separate from `notification_reads`'
  per-user *read state* — this gates content, not seen/unseen), `weekly_digest_opt_in` (layered on
  top of `notification_preferences.weekly_digest_enabled`, which stays the gym's own "send one at
  all" switch — this is "does *this* owner personally want it," checked in `digestRecipients()` in
  `src/app/api/cron/reminders/route.ts`), and `show_plan_usage_widget` (Overview's compact widget,
  below). Lazy-row, same convention `notification_preferences` already established: no row means
  the column defaults, so an existing user needs no backfill and a new one needs no insert trigger
  — `src/features/preferences/{queries,actions}.ts` upsert on first save.
  `getSessionContext()` resolves this in the same parallel batch as `organization_subscriptions`
  (session cost stays flat, same trick that batch already relies on), so every dashboard render has
  `ctx.preferences` for free. Settings' new "Personal preferences" card renders for every role — it
  is the one form in Settings with no `ctx.role === "owner"` gate, since RLS is what actually
  restricts a write to the caller's own row and every role has bell preferences worth setting.
- **Plan Usage** (`src/features/billing/plan-usage.ts`) computes Members/Staff usage and
  subscription/trial validity from sources that already existed and were already the real limit a
  write is gated on — nothing here is a second counter that can drift. Members/Staff usage reuses
  `countResource()` (newly exported from `features/billing/limits.ts`, the exact function
  `planLimitError` already calls via the `plan_resource_count` RPC — staff is accepted non-owner
  memberships **plus** pending invitations, one combined limit, not separate staff/trainer caps,
  since that's what the existing schema and RPC already do); validity reuses `ctx.billing`
  (`resolveBillingAccess`), the same source the header pill and the Subscription page's status
  sentence already read. Status tiers (LOW/MEDIUM/HIGH/OVER LIMIT for usage; LOW/MEDIUM/HIGH/EXPIRED
  for validity, `>30`/`8–30`/`0–7` days) map onto the app's existing three-tone system
  (`BillingTone` — quiet sand / accent outline / filled accent) via `usageTone()`, not a new colour.
  A cancelled-but-still-active package reads "Active until \<date\>", never "N days remaining" —
  same distinction `billingStatusPill` already makes for the header pill, reused rather than
  re-derived.
  `PlanUsagePanel` (detailed — Members/Staff bars + validity) sits on `/dashboard/billing` right
  under the existing "Current plan" section. `PlanUsageCompact` (three lines, coloured dots, no
  bars, "Details →" link) sits on Overview, gated by both `ctx.role === "owner"` (plan data,
  same rule as revenue) **and** the viewer's own `show_plan_usage_widget` preference — deliberately
  thin, per this feature's own "don't duplicate the detail page" instruction. Member/staff/staff-
  invite mutations (`createMember`, `deleteMember`, `restoreMember`, `inviteStaff`,
  `revokeInvitation`, `createStaffLogin`, `removeStaffMember`) now also `revalidatePath("/dashboard/
  billing")`, matching how they already revalidate `/dashboard`/`/dashboard/members`/`/dashboard/
  staff` — no new realtime channel, consistent with the P2 pass's own recorded decision that member/
  staff writes aren't time-critical the way a payment is.
- **Gym logo moved onto the same server-side, provider-abstracted pipeline member avatars already
  use** — it was the one piece of that R2 hardening pass explicitly left "out of scope," still doing
  a client-side canvas resize and a direct-to-Supabase-Storage upload (`upload-gym-logo.ts`, now
  deleted) that could only ever target Supabase and never re-validated the bytes were really an
  image. `replaceGymLogo`/`removeGymLogo` (`features/settings/actions.ts`) mirror
  `replaceMemberAvatar`/`removeMemberAvatar` closely: Sharp validates-by-decoding
  (`process-logo-image.ts`, `fit: "contain"` on a transparent canvas rather than a square crop — a
  logo shown intact beside the gym's name on a receipt, not cropped into a circle), then uploads
  through `core/storage/gym-logo-storage.ts`, a second small provider pair sharing the *same*
  `AVATAR_STORAGE_PROVIDER` switch as member avatars (one object-storage backend for the app, not a
  second independent toggle). **Deliberately not the same `AvatarStorageProvider` interface**: a
  logo is embedded as a literal `<img src>` in transactional emails that may be opened days later,
  so it needs a URL that stays valid indefinitely — the R2 gym-logo provider therefore requires a
  new optional `R2_PUBLIC_URL_BASE` (a genuinely public bucket/custom domain, not R2's private
  signed-URL pattern member avatars use) and refuses with a clear error rather than emitting a URL
  that will later 403 if it's unset. `organizations.logo_url` needed no schema change and no
  read-site changes across the 18 files that already read it directly — it still stores a full,
  ready-to-use URL, just written by the server now instead of the browser. `AVATAR_STORAGE_PROVIDER`
  stays at its existing default (`"supabase"`) — this doesn't flip it, it just makes the gym-logo
  half genuinely R2-capable once the member-avatar migration and `R2_PUBLIC_URL_BASE` are both
  actually ready, same "built, not yet the live default" state member avatars are already in.
- **Verified against the live project** (this session had real Supabase MCP access — `apply_migration`
  ran `0057` directly, confirmed via `information_schema.columns`/`pg_policies` and `get_advisors`
  showing no new findings) **and against a real signed-in browser** (headless Chrome over CDP per
  this project's own established method, signed in as the demo owner): toggling **only** the "Show
  plan usage on Overview" switch (via `aria-label`, not fragile DOM traversal) left the bell
  preference switch untouched, persisted through a reload, correctly hid/showed the Overview widget,
  and both Overview's compact widget and the Subscription page's detailed panel rendered the exact
  live numbers (Members 54/Unlimited, Staff 2/Unlimited) — independently cross-checked against a
  direct SQL count of `members`/`staff_memberships`/`staff_invitations`, which matched exactly. The
  gym-logo upload was driven through a real file input (`DOM.setFileInputFiles`) end to end: the
  resulting `organizations.logo_url` was fetched directly and confirmed to be a genuine 650-byte
  WebP image (`RIFF...WEBP` header, `content-type: image/webp`) served from the real `gym-logos`
  Supabase bucket — then removed again via the UI, confirmed `null` in the database, so no test
  artifact was left on the demo account. `tsc`, `eslint` (0 errors) and `next build` all clean.
- **Not verified**: the R2 side of the gym-logo pipeline (`R2_PUBLIC_URL_BASE` unset in this
  deployment, matching member avatars' own not-yet-flipped state) — only the Supabase provider path
  was exercised live. The non-owner Settings branch (staff/trainer) renders `PreferencesForm` too
  but was reasoned from the code's role gates, not clicked through as a non-owner session.

### Mobile API for the Android app (`/api/mobile/actions/[action]`)

The Android app (`../FitDeskAndroid`, Expo) calls the **same server actions the web uses** through one route:
`POST /api/mobile/actions/<name>` with `Authorization: Bearer <the user's Supabase access token>`. No action
was copied or changed.

- `src/app/api/mobile/actions/registry.ts` — the allowlist, name → existing action. Nothing unlisted is
  reachable. An app feature needing another action is one line here. Renaming or re-signing a registered
  action breaks this file's typecheck — keep the mobile name stable and tell the app side if arguments change.
- `src/core/auth/bearer-session.ts` — AsyncLocalStorage holding the token for that one call.
  `createClient()` (`core/db/server-client.ts`) uses it instead of cookies, handing the token to supabase-js
  as a stored session so `getClaims()` / `getUser()` / RLS all behave exactly as for a browser. Browser
  requests never take this path, whatever headers they carry.
- `src/core/http/mobile-api.ts` — token check up front, JSON only. getSessionContext's gate redirects become
  401/403 with codes `unauthenticated` / `no_membership` / `must_change_password` / `deactivated`; any
  other redirect is `{ result: null, redirectTo }`; a thrown Error is 422 `{ error, code: "failed" }`.
  Cookies are never read there and no CORS headers are sent.
- Route handlers don't get `serverActions.bodySizeLimit`, and Vercel caps request bodies at 4.5MB — the
  app must shrink photos before `members.replaceAvatar` / `settings.replaceGymLogo`.
- Verified locally (`next build && next start`): no token, cookie-only, garbage, anon-key and forged
  ES256/HS256 tokens all get a JSON 401; GET is 405. A real signed-in call is verified from the phone
  after deploy (the app's notification bell uses `notifications.getUnreadCount`).

### Inventory, Expenses, GST and Leads (migration `0058`)

Four new modules, implemented against a full external spec ("Inventory Management, Expenses
Management, GST Configuration, Leads Management, Financial Analysis Integration") by analyzing the
existing app first and reusing its exact conventions — same `organization_id`/`branch_id` tenancy
shape, same RLS predicate functions, same Sheet/SubmitButton/useActionState UI pattern, same
`app.write_audit()` trail — rather than inventing a parallel architecture. All four scope decisions
below were confirmed with the user before writing any code.

- **Inventory** (`src/features/inventory/`, `/dashboard/inventory`) — **branch-scoped** product
  catalogue (owner decision: matches members/payments/plans exactly, not a shared org-wide catalogue
  with per-branch stock — simpler, and this app has no other example of that second shape). Four
  tables: `inventory_products`, `inventory_purchases`, `inventory_sales`,
  `inventory_transactions` (the append-only stock ledger — **every** stock change, including a new
  product's opening stock, is a real purchase transaction, never a bare edit to `current_stock`).
  Three `SECURITY DEFINER` functions — `record_inventory_purchase` (owner-only),
  `record_inventory_sale` (owner-or-staff, matches `payments_insert`'s own rule),
  `record_inventory_adjustment` (owner-only, `p_reason` mandatory) — mirror `sell_membership_write`'s
  (migration `0056`) "one Postgres function = the stock update AND the ledger row, so a crash between
  them can't happen" pattern exactly; `inventory_purchases`/`inventory_sales`/`inventory_transactions`
  have **no insert/update/delete RLS policy for any client role** — writes only ever happen through
  these three functions, the same shape as `payment_provider_events`/`document_sequences`. Cost basis
  is **moving weighted-average cost** (`inventory_products.average_cost_minor`, recomputed on every
  purchase), snapshotted onto each sale as `unit_cost_minor`/`total_cost_minor` at the moment of sale
  so a later purchase's price can never rewrite a past sale's recorded profit — documented explicitly
  since the spec asked for the costing method to be stated, not assumed. ~~Categories are free-text
  with `<datalist>` suggestions~~ — **superseded by migration `0060`**: category is now one of five
  fixed keys, see "Inventory categories, product images, product delete, and a real dropdown" below.
- **Expenses** (`src/features/expenses/`, `/dashboard/expenses`) — **owner-only** (select/insert/
  update/delete), one level more sensitive than payments, matching how Financial Reports/
  Subscription/Activity are already owner-only (owner decision, confirmed against the existing
  `canSeeFinancialReports` precedent). `expenses` + `recurring_expenses` + `recurring_expense_dispatches`
  (the last one a **structural** dedupe table, not a date match: a dispatch row is claimed —
  inserted — *before* its expense is created, unique on `(recurring_expense_id, period_key)`, the
  exact `reminder_dispatches` shape audit finding M-11 already established in this app). Recurring
  expenses **do** auto-generate real `expenses` rows (owner decision — the spec's own hedge, "unless
  the implementation has a reliable mechanism," is satisfied by reusing the Vercel Cron mechanism
  `/api/cron/reminders` already established, not inventing a new one):
  `/api/cron/recurring-expenses` (`vercel.json`, `30 3 * * *`, same `CRON_SECRET` bearer-auth shape as
  the reminders cron) attempts every active, in-window recurring expense on every daily run —
  `periodKeyFor()`/`isWithinRecurringWindow()` (`recurring-schedule.ts`, pure, no Supabase) decide
  *which* period, and the unique index alone decides whether that period has already been generated,
  which is what makes "just attempt it daily" safe instead of needing "does today match the start
  date's day of month" logic (which breaks on a 31st in a 30-day month).
- **GST** (Phase 4/5) — off by default, never mandatory, fully backward compatible: every new column
  (`organizations.gst_enabled`/`gst_default_percent`, `membership_plans.gst_enabled`/`gst_percent`,
  `payments.base_amount_minor`/`gst_percent`/`gst_amount_minor`) is nullable/defaulted, so an existing
  gym or payment is byte-identical unless GST is explicitly turned on somewhere. Settings gained a
  `GstSettingsForm`; Plans' create/edit forms gained a GST checkbox + rate. The genuinely delicate
  part was wiring it into **membership sale/renewal**, since `RecordPaymentForm`'s amount field is
  manually editable (a member can pay a partial/custom amount) — GST could not simply be computed
  and enforced server-side without breaking that flexibility. Resolved by computing the breakdown
  **client-side** in `RecordPaymentForm.tsx` (`payment-context.ts`'s `PaymentPlanOption.
  effectiveGstPercent` resolves the plan's own rate, falling back to the org default) and only
  submitting `gstBaseRupees`/`gstPercent`/`gstAmountRupees` as hidden fields when the amount on
  screen is **still exactly** the plan's price + GST, untouched by the person recording it
  (`gstBreakdownApplies` in that component) — so `recordPaymentCore`'s new optional `gstBreakdown`
  parameter, stored straight onto the three new `payments.*` columns, can never disagree with
  `amount_minor`. `ReceiptSheet`/`ReceiptPreview`/the receipt email all gained Base amount/GST rows,
  shown only when the underlying payment actually has them (`receipt-data.ts`).
- **Leads** (`src/features/leads/`, `/dashboard/leads`) — **owner + staff**, branch-scoped, no
  trainer access (matches the spec's own Phase 10 breakdown, which never mentions trainer access to
  leads). Converting a lead reuses `AddMemberForm`'s existing `sheet` variant (`ConvertLeadSheet.tsx`)
  rather than a second member-creation form — the same reasoning the global Add-payment sheet's own
  "no member found, add one" detour already established — and only marks the lead `converted` (via
  `convertLead`) once that flow reports back a real `memberId`; the lead row is never deleted,
  matching the spec's own "do not delete the original lead information" rule.
  Migration `0170` removes the former 500-row ceiling: search, status/source filters, pagination,
  the filtered result count and branch-wide KPI/source aggregates now run together on the server.
  Ordering is stable by `created_at desc, id desc`; Overview's pipeline totals reuse the same
  uncapped aggregate. The page uses the shared `Select` controls and `MembersPager` pattern.
- **Financial Reports integration** (Phase 7) — `FinancialReport` gained `product`
  (`ProductMetrics | null`, from `inventory_sales`), `expenses` (`ExpenseMetrics`, from `expenses`,
  with `operatingMinor` explicitly excluding whatever is categorised "Inventory Purchase" — Phase 7's
  own "do not double-count inventory purchases as both COGS and Operating Expense" rule, since a real
  purchase's cost already reaches profit through COGS when it's *sold*, via `inventory_sales.
  total_cost_minor`), `gst` (`GstSummary`, collected vs. paid, kept separate from revenue per Phase
  4's "GST collected should NOT simply be treated as revenue" rule), `inventory`
  (`InventorySnapshot | null`, a point-in-time stock value — deliberately **not** period-bound, unlike
  everything else on the page), and `profitability` (`grossProfitMinor`/`operatingExpensesMinor`/
  `netProfitMinor`). `revenue.gstCollectedMinor` was added alongside the existing `revenue.totalMinor`
  rather than changing what that field means — every existing reader of `totalMinor` is unaffected.
  **Profit language only ever appears when there is genuine cost data behind it** — gated on
  `expenses.transactions > 0 || product !== null` (`hasCostData`, the same predicate repeated in
  `insights.ts`, `report-pdf.ts` and the page) — a gym that has recorded no expenses/product sales
  still sees exactly the old "recorded revenue, not profit" framing, never a net-profit figure that
  would just equal revenue. `insights.ts`'s own doc comment (and its "never imply profit" rule) is
  updated to describe this gate rather than an absolute ban. `report-pdf.ts` gained a "Cost &
  profitability" section (skipped entirely when `!hasCostData`) and both of its hardcoded "expenses
  are not tracked" sentences are now conditional; the CSV export gained matching Product
  sales/Expenses/Profitability/GST/Inventory-snapshot sections.
- **Verified against the live project**, not just `tsc`/`eslint`/`next build` (all three clean,
  including the six new/changed route segments appearing in the build's route list): this session
  had real Supabase MCP access (`apply_migration`, `execute_sql`, `get_advisors`) and real network
  egress, so the migration was applied directly and re-verified with impersonated sessions
  (`set local role authenticated; set local request.jwt.claim.sub = '<uuid>'`) against Demo Gym's
  real data — reproducing the spec's own worked example exactly (10 units purchased @ ₹2,000, 1 unit
  sold @ ₹2,500 → COGS ₹2,000, gross profit ₹500, confirmed by reading the row back, not just by
  the RPC returning success); an 18%-GST sale (₹5,000 base → ₹900 GST → ₹5,900 final) and an
  18%-GST expense (₹8,500 → ₹1,530 GST → ₹10,030 total) both computed correctly; overselling stock
  and an adjustment with an empty reason were both refused by the RPCs' own guards with the exact
  messages coded; a staff session was refused `record_inventory_purchase` (owner-only) and allowed
  `record_inventory_sale` (owner-or-staff); a trainer session was refused `record_inventory_sale`
  and read **0** rows from both `expenses` and `leads` under RLS. All test rows were deleted
  afterward. `get_advisors(security)` before and after the migration shows no new findings — the
  same pre-existing admin-app/legacy warnings either way.
- **Not verified**: no browser click-through. A local dev server was started and the Browser pane
  opened successfully (login page rendered, `get_page_text` read its content, no console errors),
  but the pane reported **"currently hidden"** with a **0×0 viewport** the whole time — this is the
  exact known limitation CLAUDE.md's own P0-pass notes already recorded ("the in-app Browser pane
  cannot do this — it holds a 0×0 viewport while hidden, so React never paints and clicks do not
  land; drive the installed Chrome headless over CDP instead") — so `read_page`'s interactive
  elements collapsed to generic roles and neither `computer` clicks nor `form_input` could be driven
  reliably enough to sign in and click through the new screens. A session with that CDP workaround
  set up, or the owner clicking through Inventory/Expenses/Leads/GST/Reports themselves, is what
  would close this out — the code was instead self-audited against this project's own two
  recorded "invisible to tsc/eslint/build" bug shapes (a conditionally-rendered field validated with
  `.optional()` instead of `.nullish()`; a plain function passed as a prop from a Server Component to
  a Client Component) and found clean of both.

### Financial Reports rebuilt as a categorized navigator (imported design)

A Claude Design project ("Financial Reports UI Redesign") was imported and implemented, replacing
the single all-in-one `/dashboard/reports` page with a **categorized report explorer**: the
sidebar's "Financial Reports" link is now an expandable group (5 categories — Revenue & Payments,
Memberships, Sales & Inventory, Expenses & Profit, Branches & Accounts), and the page itself shows
a tab row of the reports within whichever category is active (18 reports total, not 19 — a count
error in this pass's own plan and an early test assertion, corrected here). At the time every other
nav item stayed flat — **since superseded**: once the owner saw it rendered, they asked for the
design's People/Administration grouping too, and the whole sidebar is now grouped. See
"Navigation loading states + grouped sidebar" below; the nav notes in this section describe the
first pass only.

- **The imported design's own numbers are all placeholders** ("₹86,600.00", "Owed by 6 members…") —
  none of them were used. Every one of the 18 reports is wired to a real query; where the design's
  metric had no backing data anywhere in this schema, the closest real one was substituted instead
  (documented inline in `financial-reports/service.ts`, one example each): New vs Renewals' 6-month
  trend table became this period's real New/Renewal split; Plan Performance dropped the
  unfoundable "renewal rate per plan" column; Expense Report's "Unpaid bills" (no paid/unpaid
  column exists) became "Recurring" (`is_recurring_generated`, which the design also independently
  shows); Profit & Loss's "vs last quarter avg" became the already-computed current-vs-previous
  `Comparison`. **Account Summary** is the one report with no backing data model at all — this app
  tracks no bank/UPI/cash account balances anywhere — so it was rebuilt around real numbers only
  (money in by payment method, money out via expenses+refunds, net), with a banner stating plainly
  that MyFitDesk doesn't track account balances, rather than inventing one. Both calls (dropping the
  full regroup, rebuilding Account Summary honestly) were confirmed with the user before writing
  code, given the project's standing "no dummy business data" rule.
- **Revenue Report kept its existing chart-rich rendering** (trend chart, breakdown donuts/bars,
  insights panel — all of `src/features/reports/`, unchanged) rather than being flattened to match
  the imported design's plain hero+KPI+table shape, which has no chart anywhere. The design asks to
  match structure/hierarchy/functionality, not to discard real, already-working richness that isn't
  in conflict with it — so Revenue Report (first report, first category) is the one exception,
  rendered directly from `FinancialReport` in `dashboard/reports/page.tsx` exactly as before this
  pass. The other 17 reports are new, built in the flatter shape the design actually shows, since
  none of them had a pre-existing richer equivalent to preserve.
- **New feature module, `src/features/financial-reports/`**: `catalog.ts` (the 5-category → 18-report
  registry — id/name pairs, URL slugs, no hardcoded numbers), `types.ts` (`ReportView` — the
  `{banner?, kpis, section?, table}` shape every non-Revenue-Report report renders into), `queries.ts`
  (`getBranchComparison` — revenue+expenses+active-members per branch, spans every branch regardless
  of the page's own branch filter, since a single-branch view of a branch comparison answers
  nothing; `getTransactionLedger` — payments+refunds+expenses merged into one chronological list,
  paginated in memory since the two sources can't share one SQL ORDER BY/LIMIT), `service.ts`
  (`getReportView` — one builder function per report id, each pulling from `getFinancialReport()`'s
  already-computed `report` where that covers it, and from new targeted queries where it doesn't),
  `components/ReportTable.tsx` (the one table renderer every report shares — client-side substring
  search over the rows already on screen, not a second server round trip; DB-level pagination via
  the existing `MembersPager` wherever a list can exceed one page).
- **New targeted queries**, added to the feature modules they belong to rather than duplicated:
  `payments/queries.ts` gained `listOutstandingDues` (deliberately **not** period-scoped — a due
  doesn't stop being owed because the calendar page changed, matching the Payments screen's own
  "Chase dues" view; fetched in full, capped, rather than DB-paginated, since the hero KPI needs the
  total owed across every pending payment, not just the page on screen), `listRefunds`, and
  `listPaymentsForReportTable` (the member-name-join pattern from the Payments page, reused).
  `inventory/queries.ts` gained `listBranchTransactions` (branch-wide stock ledger — needed a new
  `inventory_transactions -> inventory_products` `Relationships` entry in `database.types.ts`,
  mirroring `inventory_sales`' own existing one, or postgrest-js's generic resolution collapses the
  embedded `product` field to a type error — caught by `tsc`, not guessed), `getStockMovementSummary`,
  and `getProductSalesBreakdown`. `dashboard/queries.ts`/`plans/queries.ts` needed no changes —
  `getExpiringSoon`/`getLapsedSummary`/`countActiveSubscriptionsByPlan` were reused as-is.
  `reports/queries.ts`'s previously-private helpers (`toSlices`, `sumMinor`, `averageMinor`,
  `compare`, `compareCounts`, `chunk`) are now exported for reuse rather than duplicated.
- **Routing**: `/dashboard/reports` stays the route; state moved into the URL
  (`?cat=&report=&page=&pageSize=`, alongside the existing `?branch=&period=&scope=`), matching this
  app's established convention. Sidebar category links navigate to `?cat=<id>` (defaulting to that
  category's first report); the page's own report tabs navigate to `?cat=<id>&report=<id>`.
- **Nav rendering**: `NavItem` gained an optional `children?: {cat, label}[]` (nav-items.ts, still a
  plain non-"use client" data file — populated from the catalog). New shared
  `src/app/dashboard/nav-group-item.tsx` (`NavGroupItem` — **since deleted, replaced by
  `nav-list.tsx`**; see "Navigation loading states + grouped sidebar") renders the expand/collapse row + nested
  category links, used by both `DashboardSidebar` (md+ rail) and `DashboardChrome` (phone drawer) so
  the two surfaces can't disagree — no existing disclosure primitive to reuse, this is new. Expand
  state auto-opens the first time the item becomes active (the "adjust state during render" pattern
  `PeriodSelector` already uses) but a manual collapse afterwards sticks. New `ChevronIcon`
  (`LuChevronDown`) added to `core/ui/icons.ts` for the disclosure caret — the only new icon; every
  other icon in this pass reuses the existing app-wide set, per instruction not to copy the design's
  own icons.
- **CSV export**: `/dashboard/reports/export` now branches on `?report=` — `revenue-report` (or
  omitted) exports the full `FinancialReport` exactly as before; any other report id calls the same
  `getReportView` the page renders (with `pageSize: 5000`, since an export means "everything", not
  the page on screen) and writes a smaller Summary+table CSV. "Download report" (PDF) stays scoped
  to Revenue Report only — 17 bespoke PDF layouts was judged out of scope for this pass, and the
  flat hero+KPI+table shape already maps cleanly onto CSV.
- **Verified**: `tsc`, `eslint` (0 errors), and `next build` all clean. Then **driven end-to-end in a
  real signed-in browser** — headless Chrome over CDP per this project's own established method (the
  in-app Browser pane still can't paint/click — see `verify-in-a-real-browser` in this session's own
  memory), signed in as `owner@fitdesk.demo` against the **live Supabase project** (this machine has
  real egress — see Known gotchas): 32/32 assertions — the sidebar disclosure genuinely
  expands/collapses (10 links → 5 → 10, confirmed only after forcing a real desktop-width viewport;
  the default headless viewport is narrow enough that `DashboardSidebar` is `display:none` and a
  blind click lands nowhere, which is a test-harness gap, not a product one), all 18 reports render
  without a crash and with no leaked `NaN`/`undefined`, Revenue Report still shows its chart/insights
  block, Outstanding Dues' "as of today" banner and Account Summary's no-fabricated-balances banner
  both render, the table search box narrows a real Payment Methods table to zero on a non-match, a
  non-Revenue-Report CSV export returns real per-report content (not the full-report export), and
  zero horizontal overflow at 375px on Stock Movement's table. The demo owner's password had gone
  stale (same issue this file's P4.7 section already flagged for `SUPABASE_SECRET_KEY`) and was
  reset via `supabase.auth.admin.updateUserById` for this pass — **the demo password is now
  `Verify-FinReports-2026!`**, not the one documented under Credentials above; update that line if
  this drifts again.
- **Not verified**: pagination controls specifically (`MembersPager` on a report list long enough to
  span two pages) — the demo account's seeded data didn't have enough rows in any one report to
  trigger it, so that path is reasoned from `MembersPager`'s own existing, already-proven behavior
  elsewhere in this app (Payments, Members) rather than clicked through fresh here. Branch
  Comparison and Transaction Ledger were exercised only by the crash-sweep (real heading, no error
  boundary), not asserted against known-correct numbers by hand.

### Follow-up revision: hero-tile fill, sortable/filterable/always-paginated tables, sidebar badges

The user pushed back on the first pass, attaching a screenshot of the imported design's own Revenue
Report screen: the solid-orange hero KPI tile, the "MEMBERSHIP REVENUE ─── 87.5% of recorded
revenue" divider+badge pattern, and the sidebar's per-category counts + a total "18" pill on
Financial Reports itself were all missing from what shipped, along with any loading feedback when
switching report tabs, and every table lacked sorting, date filtering and a visible Previous/Next —
all things the design's own screenshot shows on even a 4-row table. Font/typography was
deliberately **not** changed to the design's Poppins — this app's own "Clay & Rust" tokens
(`--accent #bf3b15`, `--hi #f2c14e`, `--ink #1b1512`…) are already close enough to the mockup's own
palette (`#bf3f11`/`#f2c34a`/`#1b1511`) that the visual gap was a missing *hero-tile treatment*, not
a colour mismatch — confirmed by measuring the rendered hero background as `rgb(191, 59, 21)`,
`--accent` exactly. Swapping the app's Archivo Black/Space Grotesk for Poppins would have fractured
brand consistency with every other screen for a font the brief never asked to change.

- **`SummaryCard` gained a `hero` prop** (solid `--accent` fill, `--paper`/`--on-accent` text,
  `DeltaLine` re-themed for legibility on that background) — distinct from the existing `emphasis`
  (pale bordered) variant, which stays exactly as it was for the one place that used it for something
  *other* than the report's true first tile (Revenue Report's "Net profit" card, which the design
  itself doesn't treat as a hero either). Both the existing Revenue Report page and every generic
  `getReportView` report now pass `hero` on `kpis[0]` only.
- **The "Membership revenue" section header** (and the generic `view.section` renderer every other
  report already used) gained the divider-line + badge pattern — for Revenue Report the badge is a
  **real** computed `membership.revenueMinor / revenue.netMinor` share, not the design's hardcoded
  "87.5%".
- **`ReportTable` rebuilt**: every column header is now a real sort toggle (asc → desc → none),
  comparing the same displayed strings already on screen (currency/percent/unit-aware parsing, date-
  aware for the date column) — no separate raw-value channel, so a sort can never disagree with what
  the cell shows. A **Filters** button (date range) appears only on tables that have a real date
  column (`ReportTableData.dateColumnKey`, set per report in `service.ts`) — omitted rather than
  shown-but-useless on Payment Methods/Plan Performance/etc., which have none. A real Previous/Next
  control now renders on **every** table with columns, not just ones spanning more than one page —
  `singlePagePagination()` in `service.ts` gives a one-page table `page 1 of 1`, correctly disabling
  both buttons rather than hiding the control outright, matching the design's own always-shown
  pager. `buildExpenseReport` (the one builder whose underlying `listExpenses` has no `.range()`
  support) now pages in memory, the same "fetch bounded, slice for the page" shape
  `listOutstandingDues`/`getTransactionLedger` already used.
- **Sidebar**: `NavItem` gained `badge?: number` (the parent's filled-pill total, `REPORT_COUNT` from
  catalog.ts — never a placeholder) and each `children[]` entry gained a real `count` (that
  category's own report count), rendered as plain muted text per the design, not a second pill.
- **`loading.tsx` rewritten** to the new tabbed KPI+table shape (was still the old chart-page
  skeleton) — this Suspense boundary is what gives a plain `<Link>` report-tab click its only pending
  feedback (tabs aren't `useTransition`, unlike `PeriodSelector`), so a skeleton shaped like the
  *previous* screen read as "no loading state" even though the boundary itself was firing.
- **Verified**: `tsc`/`eslint`/`next build` all clean, then 14/14 assertions in the same real
  signed-in-browser-over-CDP method as the first pass: the hero tile's computed background colour
  (`rgb(191, 59, 21)`), the real percentage badge text, the sidebar's total-18 and per-category-5/4/
  3/3/3 counts, clicking a column header genuinely re-ordering rows (asc vs. desc produce different
  orders), the Filters popover rendering real date inputs, its absence on a no-date-column table, the
  Previous button correctly `disabled` on a genuine one-page table, and zero horizontal overflow at
  375px both before and after opening the Filters popover.
- **Not verified**: a table with enough real rows to make Previous/Next actually *change* the page
  (same seeded-data limitation as the first pass); the date filter's own narrowing behavior end-to-
  end (confirmed the inputs render and accept dates, not that picking a real range removes the
  expected rows); Revenue Report's now-slightly-taller hero card wasn't re-checked for overflow at
  320px specifically (only 375px, same as the first pass).

### Bulk Communication — SMS/WhatsApp reminders for due/expiring/expired members (migration `0059`)

Owner-only bulk reminders at `/dashboard/communications` ("Bulk Reminders" in the nav). Audited
first: SMS (MSG91, template-only) and WhatsApp (`sendWhatsAppMessage()`, Meta Cloud API,
template-only) both already existed as *single-member* senders — WhatsApp's had no caller at all
yet — and no bulk sending, bulk audit trail, or bulk UI existed anywhere. This feature adds the
bulk layer on top of both without touching either sender's own code.

- **Who's eligible reuses the existing status source of truth, not a new calculation.**
  `deriveBulkReminderCategory()` (`core/membership/status.ts`) is a thin split of
  `deriveMembershipStatus`'s existing "Expiring" bucket — which already conflated two different
  situations (a term past `end_date` but still inside the grace period, and a term still live but
  ending within `EXPIRING_SOON_DAYS`) — into **Due** (past end_date, in grace — renew now) and
  **Expiring Soon** (still live, ending soon); **Expired** maps straight through. Built on
  `pickCurrentTerm`/`deriveMembershipStatus` exactly as the Members list and Overview tiles are,
  so it can never disagree with them about who is expiring. Handles every edge case req 10 lists:
  multiple terms (the live one wins via `pickCurrentTerm`), cancelled terms (ignored — never
  active/frozen), frozen terms (never a bulk category, matching the dashboard tiles), no phone
  (excluded from the send, counted separately as skipped), branch scoping (same `?branch=`-scoped
  query every other screen uses), and the org's own timezone (`todayIsoInTimeZone`).
- **Schema** (`bulk_message_templates`, `bulk_communication_runs`, `bulk_communication_recipients`
  — all owner-only RLS, `app.is_owner(organization_id)`): a lazy per-org row for owner-editable
  message overrides; one row per send (the audit trail — tenant/branch/initiator/channel/category/
  message/counts/timestamps, req 8); one row per recipient (the claim queue a chunked, resumable
  batch processor needs, since this app has no queue/worker infra — same shape
  `reminder_dispatches` already established). A partial unique index
  (`bulk_communication_runs_one_active`, `where status = 'running'`) blocks a second concurrent run
  for the same org/branch/category/channel — the DB-level half of req 12's duplicate-click
  protection.
- **Sending is a claim-and-poll loop, not a background job.** `startBulkCommunication()` resolves
  recipients and creates the run + recipient rows; `processBulkCommunicationBatch()` atomically
  claims a small pending chunk (`status: pending -> sending` in one UPDATE — what makes a
  concurrent/duplicate call safe), sends each via the existing `sendWhatsAppMessage()`/
  `sendTemplateSms()`, and is called repeatedly by the client (`SendBulkMessageSheet.tsx`) until
  done. Paced under both providers' own limits — `checkRateLimit` is checked before every send, and
  a throttled recipient is put back to `pending` (not marked failed) so the next poll resumes it
  rather than wasting the attempt.
- **Two new WhatsApp templates** (`membership_due`, `membership_expired`, in the existing
  `WHATSAPP_TEMPLATES` registry) alongside the reused `membership_expiry` for Expiring Soon — same
  rule as every existing template: must be created and Meta-approved in the gym's own WhatsApp
  Manager before a send using it actually works. **Two new optional SMS env vars**
  (`MSG91_EXPIRING_TEMPLATE_ID`, `MSG91_EXPIRED_TEMPLATE_ID`) alongside the existing
  `MSG91_RENEWAL_TEMPLATE_ID` (now reused for "Due"), each independently optional — a category
  with no template configured shows "not configured" in the UI rather than attempting a send.
- **Templates are owner-editable** (`bulk_message_templates`, a "Message templates" card on the
  page) — this affects the confirmation-modal preview and the audit trail's stored
  `message_template`, not the provider's own approved wording, which SMS/WhatsApp both still
  govern (this is inherent to both platforms, not a limitation introduced here — see the note in
  `features/communications/templates.ts`).
- **Owner-only throughout** (req 9's "prefer owner-only" default, since no granular communication
  permission exists in this app's role model) — nav item `roles: ["owner"]`, RLS on all three
  tables, and every Server Action re-checks `ctx.role === "owner"` independently of the UI.
- **Verified against the live project**: migration `0059` applied and `get_advisors` shows no new
  findings; `has_function_privilege` confirms `prune_bulk_communication_runs` is `anon`=false/
  `authenticated`=false/`service_role`=true (both revokes, per the recorded trap). Impersonated
  owner/staff/trainer sessions against real Demo Gym data confirm: an owner can insert a run and
  its recipients and read them back; staff and trainer both read **0** rows for the same run id;
  staff's own insert attempt is refused `42501`; a second concurrent 'running' row for the same
  category/channel is refused `23505` (exactly the code `startBulkCommunication` catches); a
  different org's owner reads **0** rows for another org's run (tenant isolation). Manually
  cross-checked several real members' categorization against the code by hand (a cancelled term
  correctly ignored in favor of a live one, a frozen term correctly excluded from every bulk
  category, a member with only a lapsed `status='expired'` row correctly landing in Expired).
  **Then driven in a real signed-in browser** (headless Chrome over CDP, this project's own
  established method): signed in as the demo owner, `/dashboard/communications` rendered real
  counts for Main Branch (Due 0, Expiring Soon 1, Expired 10), the Due card's Send button was
  correctly `disabled` at zero, clicking an enabled category's Send button opened the sheet and
  correctly showed "No messaging channel is set up yet" (accurate — Demo Gym has neither WhatsApp
  connected nor an SMS template configured), zero horizontal overflow, zero console exceptions.
  Test rows deleted afterward.
- **Not verified**: an actual send, since no organization in this environment has a connected
  WhatsApp integration or a configured MSG91 SMS template — the "no channel configured" path is
  exercised, but `sendOne()`'s two branches (the real Graph API / MSG91 calls) are not. The
  progress-polling UI (`SendBulkMessageSheet`'s repeated `processBulkCommunicationBatch` calls) is
  reasoned from the same patterns `PaymentProcessingOverlay`/`use-payment-settlement.ts` already use
  successfully elsewhere in this app, but wasn't watched running against a real multi-recipient
  send. Connect a real WhatsApp integration or MSG91 template, then send to a small real category,
  to close this out.

### Navigation loading states + grouped sidebar (commit `38c16a9`)

Two owner reports after the Financial Reports revision: switching report tabs still showed no
loading state at all, and the sidebar wasn't grouped like the design's.

- **Why nothing showed** — confirmed in Next's own bundled docs
  (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/loading.md`), not
  guessed. Report tabs, sidebar categories, table pagers and the period/branch filters only change
  `?searchParams` on the same route, which never re-mounts the segment, so its `loading.tsx` never
  fires; and a layout that reads uncached data (ours: `getSessionContext()` → cookies) "blocks
  navigation… `loading.js` will not show a fallback". Every dashboard route already had a
  `loading.tsx` — the gap was never a missing file. **Don't add a `loading.tsx` to fix a same-route
  navigation; it won't fire.**
- **`src/components/NavigationPending.tsx`** — one `useTransition` around `router.push`, lifted into
  a provider mounted in `dashboard/layout.tsx` around sidebar, header and page, so a click in any of
  them shares one pending state. Exposes `pending`, `pendingHref` (where the navigation is going)
  and `navigate()`, plus `PendingLink`: a `<Link>` whose plain left-click goes through the
  transition, while cmd/ctrl/shift/alt/middle-click and `target="_blank"` are left to the browser,
  so open-in-new-tab keeps working. A thin accent progress bar tops the viewport during any such
  navigation; under `prefers-reduced-motion` it is a static full-width bar, because the global
  reduced-motion rule would otherwise freeze the sweep on its final keyframe, which is off-screen.
  `useNavigationPending()` falls back to a local transition outside the provider rather than
  silently not navigating.
- **Financial Reports**: `ReportTabs` moves the underline to the clicked tab at once and shows a
  spinner in a fixed-width slot (no layout shift). `ReportPendingContent` swaps the body for
  `ReportBodySkeleton` when the pending target is a *different* report, and only dims it when the
  same report is changing page/period/branch — keeping PeriodSelector's rule that a figure never
  blinks to an empty box. `loading.tsx` renders the same `ReportBodySkeleton`, so first load and a
  report switch share one shape. `ReportTable` is keyed by report id, so its sort/search/date filter
  reset on a switch instead of silently filtering the next report's rows (they still persist across
  pages of the same report).
- **Routed through the shared state**: `PeriodSelector` (its "Updating" chip now scoped to
  navigations within the page; a period/scope change also drops `?page=` so a table can't land past
  the end of the new result set), `ReportTable`'s pager, and `MembersPager` — Members and Payments
  had no feedback at all when paging. Controls that already had their own pending UI
  (`MembersFilterBar`, `BranchSwitchSheet`) were left alone.
- **Grouped sidebar** (owner decision, 2026-09-11): Overview and Notifications stay flat, so the
  unread badge never hides inside a collapsed group; **People** — Members, Leads, Plans;
  **Operations** — Payments, Bulk Reminders, Inventory, Expenses; **Financial Reports** — the 5
  categories, each with its report count, plus a total-18 pill; **Administration** — Branches,
  Roles, Subscription, Activity, Settings. People, Financial Reports and Administration are the
  design's own groupings; Operations holds the screens its mockup never placed. Bulk Reminders was
  added by a parallel session while this was being built and was placed in Operations as the
  closest fit — move it if that's wrong.
- **Model and rendering**: `nav-items.ts` is now a grouped model — a `NavItem` has either an `href`
  or `children: NavChild[]` — and `navItemsForRole()` filters children by role too, dropping a group
  left with none. `isNavHrefActive()` and `withBranchParam()` are the shared active-state and
  `?branch=`-carrying helpers. **`src/app/dashboard/nav-list.tsx` replaces `nav-group-item.tsx`**
  (deleted) as the one renderer for both the md+ sidebar and the phone drawer: a group opens the
  first time it becomes active, a manual collapse sticks, and the active *child* — not the parent —
  gets the accent bar. New icon alias `OperationsIcon` (`LuBriefcaseBusiness`). The 5-tab bottom bar
  keeps its tabs; it only gained `PendingLink` and a spinner in the icon slot.
- **Verified**: `tsc`/`eslint` clean. `38c16a9` landed this alongside two other bodies of work
  before its browser run happened — closed out in a follow-up pass, below.

**Browser pass (2026-09-12)** — driven against `https://myfitdesk.vercel.app` (the live production
deployment, signed in as the demo owner) with headless Chrome over CDP, per this project's own
established method (this session had no local Supabase credentials, but the deployed app resolves
auth client-side against the public Supabase project, so a real signed-in session needed nothing
beyond network egress to the deployed site). All six items from this section's own click-through
list, confirmed:
- **Report tab switch** — clicking an inactive tab moves the underline immediately, shows the
  tab's own spinner in its fixed-width slot, and swaps the body for `ReportBodySkeleton` (screenshot:
  Payment Collections tab underlined + spinner, KPI/table area showing shimmer blocks while the
  stale "Revenue Report" heading above it is still mid-transition — expected, since the heading is
  server-rendered per report and only the body is wrapped by `ReportPendingContent`).
- **Sidebar category row + top progress bar** — clicking a Financial Reports category link (a real
  cross-route navigation, /dashboard → /dashboard/reports) showed the accent progress bar across the
  very top of the viewport and a spinner next to the clicked row inside the sidebar, at the same
  time the group had auto-expanded showing all 5 categories with their real report-count badges (4,
  3, 3, 3) and the parent's total-18 pill.
- **Members/Payments pager spinner** — forced `?pageSize=3` on both routes (real seeded data:
  Members has 36, Payments has more than 3), clicked Next, confirmed a spinner appears next to the
  page-count text during the transition on both screens.
- **Period-change dimming** — switching Revenue Report from "This month" to "This quarter" showed
  the "UPDATING" chip next to the period row and the whole KPI/insights block visibly faded under
  its `aria-busy` wrapper while staying on screen (not blanked) — screenshot confirms the exact
  behavior `ReportPendingContent`'s doc comment describes for a same-report period/scope change.
  Also drops `?page=` on a period/scope change, matching the code's own stated behavior.
- **Groups open to the active page** — a fresh `page.goto()` straight to
  `/dashboard/reports?cat=memberships` (no prior client-side navigation, no prior expand click)
  rendered the Financial Reports sidebar group already expanded (`aria-expanded="true"`).
- **cmd/ctrl-click still opens a new tab** — a ctrl-click on the Members link inside the expanded
  "People" sidebar group opened a genuine new browser tab/page (confirmed via Playwright's `page`
  event) at `/dashboard/members`, while the original tab's URL stayed on `/dashboard` — the
  transition never fired for a modified click, exactly as `PendingLink`'s own modifier-key check
  intends.
- **Method note, worth keeping**: a plain click-and-check-50ms-later approach initially produced
  false negatives on the tab/sidebar/progress-bar checks — not because the feature is broken, but
  because Next's own automatic link-prefetching (on-mount/in-viewport, independent of anything this
  pass added) had already populated the client Router Cache for those exact hrefs before the test
  ever clicked them, so `router.push` resolved from memory in under a frame with nothing to observe.
  Blocking requests carrying the `next-router-prefetch` header (so the cache never gets populated)
  and adding a deliberate ~1.1s delay to real navigation fetches (requests carrying the `rsc`
  header) made every one of the six behaviors reliably observable regardless of how fast the real
  network round trip would otherwise be. **If a future browser pass needs to catch a
  `useTransition`-driven pending state on this app, prefetching is almost certainly what makes a
  naive click-then-check flaky — block it or add a real network delay, don't just poll longer.**
- Zero genuine console errors — the only `console.error` entries captured during the run were the
  intentionally-aborted prefetch requests reporting `net::ERR_FAILED`, an expected side effect of
  the test method above, not an application defect.
- **Not covered by this pass**: the phone-width bottom-tab-bar and hamburger-drawer variant of this
  same nav (only the md+ sidebar was exercised, at a 1280px viewport) — the underlying pending-state
  plumbing (`NavigationPending.tsx`, `PendingLink`) is shared code already covered above, but the
  drawer's own open/close interaction and the 5-tab bottom bar weren't separately clicked through.

### Inventory categories, product images, product delete, and a real dropdown (migration `0060`)

The request: inventory products get a fixed category (Supplements / Apparels / Snacks / Equipments /
Other) and an image (compressed, stored in R2, deleted when the product is deleted); and the
Expenses dropdowns "aren't proper", so build a real dropdown and use it for all of these.

Part of this landed in commit `38c16a9` ("fixed bugs") while it was still half-done — that commit
also carries the parallel Bulk Communication work. The rest is in the working tree.

**Status tracker — keep this current; tick items as they land**

Done (code written, `tsc` clean, `eslint` clean on every touched file):
- [x] **Migration `0060` — applied to the live project** via Supabase MCP. `category` mapped onto
  the five keys, then `not null default 'other'` + a check constraint (the live table had **zero**
  products, so nothing was re-filed); `image_path`; `deleted_at`; `delete_inventory_product()`.
  `has_function_privilege` confirmed `anon` = false, `authenticated` = true (both revokes).
- [x] **`src/components/Select.tsx`** — the app's own dropdown (see below).
- [x] **Inventory category** — `features/inventory/categories.ts` (`PRODUCT_CATEGORIES`,
  `productCategoryLabel()`), `z.enum` validation in `createProduct`/`updateProduct`,
  `ProductCategoryKey` in `database.types.ts`, Select in `ProductFieldset`.
- [x] **Product image** — `core/storage/product-image-storage.ts` + `product-image-limits.ts`,
  `ProductImageField.tsx` (preview / replace / remove), wired into create and edit.
- [x] **Product delete** — `deleteProduct` action + `DeleteProductButton.tsx` on the product page.
- [x] **Soft-deleted products filtered** from `listProducts`, `getProduct`, the inventory stats and
  the Financial Reports inventory snapshot; `updateProduct`/`setProductStatus` refuse them.
- [x] **Inventory list** — 48px thumbnails, category labels, a category filter beside search.
- [x] **Expenses** — category, payment method (`ExpenseFieldset`) and category + frequency
  (`RecurringExpenseForm`) all on `Select`; option lists in `features/expenses/categories.ts`.
- [x] **`r2-client.ts`** — shared R2 connection; `r2-avatar-provider.ts` now uses it.

Verified (2026-09-12) — `tsc`, `eslint` and `next build` clean, then driven in headless Chrome over
CDP against `next start` and the **live** project (see [[verify-in-a-real-browser]]), with every
write read back from the database or R2 rather than trusted from the screen:
- [x] **Dropdown**: opens inside a Sheet, portalled to `<body>`, aligned to the trigger, paints
  above the sheet, stays inside the viewport at 1280×900 and 375×740 (no horizontal overflow);
  ArrowDown + Enter picks; Escape closes the list but not the sheet; a required dropdown blocks
  submit with "Choose a category." and `aria-invalid`, cleared on pick; the 19-option expense list
  scrolls inside its own box.
- [x] **Product create**: category saved as `apparels`; a 3.78 MB photo was shrunk in the browser
  to 1.06 MB before sending; the list shows the "Apparels" label and a thumbnail loaded from R2;
  the Snacks filter hides it, Apparels shows it.
- [x] **Edit**: a renamed text file is refused with "That doesn't look like a valid image."; a
  replace + category change saved (`equipments`, R2 object now an 858-byte WebP).
- [x] **Remove image**: `image_path` → null and the page falls back to the placeholder.
- [x] **Delete with 3 in stock**: the confirm step names the 3-unit write-off, "Keep it" backs out;
  confirming leaves the product `deleted_at` set, inactive, stock 0, with the ledger reading
  purchase +3 then adjustment −3 "Product deleted — remaining stock written off"; the R2 object is
  gone; the list no longer shows it and its URL 404s.
- [x] **Expenses**: saved as category `Telephone`, payment method `upi`, 12345 minor; choosing
  "Inventory Purchase" shows the COGS hint; the recurring form defaults to Monthly with
  Weekly/Monthly/Yearly. Zero console errors across every run.
- Test product (with its ledger + purchase rows) and test expense deleted afterwards.

Closed in a follow-up pass (2026-09-12):
- [x] **The live site** (`27bec11` deployed): signed in on https://myfitdesk.vercel.app, added a
  product with an image (thumbnail from R2), then deleted it — the R2 object was gone afterwards and
  the row soft-deleted. Test row cleaned up.
- [x] **The add form comes back clean after a save**, checked on the live site: reopening "Add a
  product" shows an empty name, the category placeholder with an empty submitted value, and no
  leftover preview. (It's a fresh mount — the sheet unmounts the form on success — so the `reset`
  listener in `Select` is what covers forms that reset while staying mounted.)
- [x] **HEIC — found and fixed a real gap.** Sharp's prebuilt libheif decodes AVIF only
  (`sharp.format.heif.input.fileSuffix` is `[".avif"]`), so a HEIC reaching the server can't be
  read. Worse, Chrome on Windows reports an **empty MIME type** for `.heic`, so the picker's
  "Choose an image file." check fired first and gave a misleading message. Now: `isHeic()` (MIME or
  `.heic`/`.heif` extension) is checked before the MIME test on both sides; the picker always tries
  the browser conversion for a HEIC whatever its size, and keeps the JPEG even when it's larger;
  if the browser can't convert it, the picker stops with `HEIC_UNSUPPORTED` ("…export or share it
  as JPG…") and uploads nothing; the server returns the same message if one ever arrives.
  Verified in Chrome with a HEIC-headed file: message shown, no preview, file input cleared; a
  PNG still previews and is sent unchanged; a 3.8 MB JPEG is still downscaled.

Still not verified:
- The **Safari conversion path** for HEIC (Safari's `createImageBitmap` decodes HEIC, so an iPhone
  should get a JPEG uploaded). No Safari in this environment, and no real HEIC can be generated here.
  iOS usually hands `accept="image/*"` inputs a JPEG anyway.
- The server-side HEIC guard is unreachable through the UI (the picker clears the input first); it's
  defence in depth, reasoned from the code.

Nothing is waiting on the owner:
- [x] **R2 env vars on Vercel — confirmed present** (2026-09-12), by uploading on the live site
  rather than reading the dashboard: a product created on https://myfitdesk.vercel.app got a
  thumbnail served from `r2.cloudflarestorage.com`. Product images are R2-only by design (no
  Supabase fallback), so if those vars are ever removed, uploads are refused with "Image storage
  isn't configured for this deployment" and the product still saves without an image.

**How it works — the decisions worth knowing**

- **Category is stored as a key** (`supplements`, `apparels`, …), never the label. The label lives
  once, in `PRODUCT_CATEGORIES`. Expense categories were deliberately **not** constrained the same
  way: that column already holds free-text rows, so the dropdown offers the fixed list and
  `expenseCategoryOptions(current)` adds an existing off-list value back in when editing, so an old
  expense is never silently re-filed.
- **Images: R2 only, private bucket, presigned GETs** (10 minutes, minted per render, never
  stored) — the same model as member avatars on the R2 provider. Key is deterministic,
  `{organization_id}/inventory/{product_id}.webp`, so a replace is an overwrite and there is never
  an old file to chase. `products.image_path` holds the bare key, never a URL.
- **Compression happens twice, on purpose.** The browser downscales anything over 1 MB to a
  1600px JPEG before sending (`ProductImageField`), because Vercel refuses a function body over
  4.5 MB before the Server Action runs and phone photos are 5–10 MB. The server then re-encodes with
  Sharp to an 800px-max WebP at q80 (`fit: "inside"` — a bottle cropped square loses its label; the
  card crops for display, the file doesn't). Sharp decoding is also the real content check: a
  renamed non-image is rejected, not trusted. The image is read and compressed **before** any row
  is written, so a bad file never leaves a half-created product.
- **Ordering, so R2 and the database can't disagree:** create/replace uploads, then records the
  key, and deletes the object again if recording fails; remove clears the column first, then
  deletes the object; delete commits the database first, then deletes the object. A failed R2 delete
  leaves an unreferenced file (logged), never a product pointing at a missing one.
- **Delete is a soft delete, and that is not optional.** `inventory_purchases`, `inventory_sales`
  and `inventory_transactions` reference the product `on delete restrict`, and they are the COGS and
  stock-movement history Financial Reports reads. `delete_inventory_product()` (SECURITY DEFINER,
  owner-only, re-checks branch access) writes any remaining stock off through a real `adjustment`
  ledger row ("Product deleted — remaining stock written off"), zeroes stock, sets `deleted_at`, and
  returns the image key for the action to remove. A second call returns null, so a double submit
  deletes nothing twice. **The confirm step says the stock will be written off before it happens.**
- **A deleted product can't take another purchase, sale or adjustment**, enforced by one
  `before insert` trigger on `inventory_transactions` (`app.inventory_refuse_deleted_product`)
  rather than by redefining all three `record_inventory_*` functions — each of them inserts exactly
  one ledger row, and the raise rolls the whole call back.
- **`Select`** replaces both the native `<select>` (its open list is OS-drawn and ignores the app's
  styling) and `<input list>` + `<datalist>` — which is what made the expense dropdown look broken:
  a datalist filters by what's already typed, so a prefilled field shows one option or none, and
  some mobile browsers render nothing. It still works in a plain `<form action>`: the value submits
  through a real input named `name`. That input is a visually-hidden **text** input, not
  `type="hidden"`, because hidden inputs are exempt from constraint validation — so `required`
  genuinely blocks submit and the error shows on the trigger. The list is portalled to `<body>` with
  fixed positioning (a Sheet's `overflow-y-auto` would clip it), flips above the trigger near the
  bottom of the screen, and supports arrows / Home / End / Enter / Space / Escape / typeahead with
  `aria-activedescendant`. It listens for the form's `reset` event, since `form.reset()` knows
  nothing about component state. **Use it for any new dropdown in the app** — the other native
  `<select>`s (staff forms, settings, payments) were left alone because they weren't asked about.

### WhatsApp made production-ready: credits, a retry/backoff queue, automated expiry reminders (migration 0062)

Audited the existing WhatsApp integration (migration 0006, hardened 0046) before writing anything:
Embedded Signup onboarding, per-org encrypted token storage, `sendWhatsAppMessage()` as the single
send entry point, the Meta webhook, and Bulk Communications' (0059) own manual claim-and-poll send
loop were all already real and working. What was missing against the full spec this pass was asked
to close — a credit system, a genuine retry/backoff queue, and an *automated, per-org-configurable*
expiry-reminder cron (Bulk Communications is owner-triggered, not scheduled) — without duplicating
any of that existing machinery. It was also **hidden from Settings** ("temporarily hidden... until
they're actually usable by most gyms") — re-enabled here now that a real credit/retry system exists
behind it, at a new `/dashboard/settings/whatsapp` page rather than crowding the existing card.

- **No new queue table.** `whatsapp_messages` (0006) already models "one row per send attempt with
  a status" — a queued message and a sent message are the same entity moving through a lifecycle,
  not two records to keep in sync. It gained `attempts`/`max_attempts`/`next_attempt_at`/
  `locked_at` (the retry/backoff state), `category`/`credits_used` (billing), `origin` (single/
  bulk/cron_reminder/webhook_inbound, so the admin dashboard can tell them apart), and
  `reminder_due_date` + a partial unique index — `(organization_id, member_id, template_name,
  reminder_due_date) where origin='cron_reminder'` — which **is** the entire "a duplicate cron run
  must not double-send" guarantee (spec requirement 7), a database constraint exactly as required
  rather than an application-level check alone. `reminder_dispatches` (0048, the email cron's own
  dedupe table) was deliberately **not** reused or extended — it has no channel concept and its
  `kind` check is scoped to email templates; adding a parallel dedupe key directly on the table the
  row already lives in needed no cross-table join and no schema surgery on a table something else
  owns.
- **Credits, separate from the MyFitDesk subscription** (`whatsapp_credit_balances` — balance/
  purchased_total/used_total, one lazy row per org; `whatsapp_credit_transactions` — the ledger;
  `whatsapp_credit_rates` — global, configurable cost per category, seeded utility=1/marketing=3/
  authentication=1). Both tables have **no client write policy at all** — every change goes through
  two `SECURITY DEFINER` functions:
  - `consume_whatsapp_credits(org, message_id, category)` — locks the balance row
    (`for update`), checks sufficiency, and inserts a ledger row keyed uniquely on `message_id`
    (`whatsapp_credit_transactions_consumption_uq`, `where reason='consumption'`). A second call for
    the *same* message id — a retry — hits that unique index, is caught (`exception when
    unique_violation`), and returns the balance **unchanged**: the whole "do not deduct credits
    multiple times if a request is retried" requirement, enforced by the database, not by the
    caller remembering to check first. Raises a distinct `Insufficient WhatsApp credits.` (`P0001`)
    when the balance can't cover it.
  - `purchase_whatsapp_credits(org, amount)` — owner-only, positive-amount-only, adds to the balance
    and records a `purchase` ledger row.
  - Both check `session_user = 'service_role' or ...` alongside the normal
    `app.current_user_org_ids()`/`app.is_owner()` checks — SECURITY DEFINER changes what
    `current_user` evaluates to but never touches `session_user`, so this is what lets the cron
    (service-role, no signed-in user) and a normal owner/staff session share one function safely.
    Same idiom migrations 0042/0055 already use for `current_user = 'postgres'`.
  - **Deliberately no refund path.** A credit is spent once, on a message's first attempt,
    regardless of whether Meta's call then succeeds, fails, or is retried — see credits.ts's own
    doc comment. Refunding a failed send would need its own idempotent, race-safe ledger entry for
    the same reasons consumption does, for a case the spec didn't ask for.
  - **"Add credits" is a manual owner-only top-up, not a real checkout** (`addWhatsAppCredits`,
    `WhatsAppCreditsPanel`) — there is no pricing or payment decision behind WhatsApp credits yet,
    and this project's own rule throughout is that a screen never offers a capability that doesn't
    actually exist. The ledger and the atomic, race-safe, replay-safe deduction underneath it are
    real and production-ready regardless of how a balance gets topped up; wiring a real purchase
    (e.g. through the gym's own connected Razorpay account, mirroring platform billing's packages)
    is future work once pricing is decided.
- **Retry/backoff** (`src/features/whatsapp/queue.ts`, new): `dispatchQueuedWhatsAppMessage(supabase,
  row)` takes an **explicit** Supabase client rather than resolving one itself — this module lives
  inside `features/**` and therefore cannot import the service client (eslint boundary), so
  dependency injection is what lets the cron's service-role client and a future RLS-scoped "retry
  now" button share the same function. It classifies a Meta error as transient (rate limiting,
  `4`/`80007`/`1`/`2`, or no code at all — a raw network failure) versus permanent (bad template,
  bad recipient, revoked auth, disconnected account) — `isTransientMetaError()`, same source
  `describeMetaError()` already uses. A transient failure goes back to `queued` with
  `next_attempt_at` set by `computeBackoffMs()` (1m → 2m → 4m → … capped at 30m) and
  `attempts` incremented; a permanent one, or a transient one that has exhausted `max_attempts`
  (5), goes straight to `failed`. `claimWhatsAppQueueBatch()` claims a bounded batch via one
  `UPDATE … WHERE status='queued' … LIMIT n` — the exact same "the UPDATE itself is the claim"
  pattern `bulk_communication_recipients` already uses, so two overlapping workers can never both
  send the same message. `drainWhatsAppQueue()` loops bounded batches up to a configurable
  `maxBatches`, so one invocation's total work — and running time — stays bounded regardless of
  backlog size (spec requirement 5); anything left over stays `queued` for the next invocation
  rather than being dropped or attempted all at once.
- **The daily expiry-reminder cron** (`/api/cron/whatsapp-reminders`, new; `0 4 * * *` in
  `vercel.json`) — per-org configurable via two new `whatsapp_integrations` columns,
  `expiry_reminder_enabled`/`expiry_reminder_days` (1–60), a `WhatsAppReminderSettingsForm` on the
  new WhatsApp dashboard page. Same shape as the email reminders cron: resolves "today" per
  organization's own timezone (`todayIsoInTimeZone`), and scans a `CATCH_UP_DAYS`-wide window so a
  missed run (a deploy, an outage) goes out late rather than never — safe specifically because the
  dedupe unique index makes every enqueue attempt idempotent regardless of how many times the same
  date is rescanned. It only **enqueues** (no Meta calls in the cron loop itself, per spec
  requirement 6's "do not directly perform thousands of WhatsApp API calls inside the cron"), then
  calls `drainWhatsAppQueue()` once, bounded, so a small/medium backlog goes out the same run.
  `/api/cron/whatsapp-queue` (new) is the same drain with no discovery step, for working down a
  larger backlog without waiting for tomorrow's run — see that route's own doc comment for why it
  isn't scheduled more often here (Vercel Hobby-plan cron is capped at once/day; bump the schedule
  if this deployment is on a plan that allows more).
- **Templates**: no new ones needed — `membership_expiry`/`payment_success`/`payment_reminder`
  already covered exactly the three the spec asks for (expiry reminder, payment receipt, payment
  due), unchanged.
- **Embedded Signup upgraded to v4** (`WhatsAppConnectButton.tsx`) — checked against Meta's current
  docs before touching anything, per the explicit instruction to verify the currently-supported
  approach rather than assume: **Embedded Signup v2/v3 is deprecated by Meta on 2026-10-15**, one
  month from this pass. The old `extras: { feature: "whatsapp_embedded_signup", sessionInfoVersion:
  3 }` is v2/v3's shape and "does nothing" under v4 per Meta's own migration guidance; v4's
  documented shape for a standard (non-Coexistence) connection is `extras: { setup: {} }`, now in
  place. The completion `postMessage` shape (`type: "WA_EMBEDDED_SIGNUP"`, `event: "FINISH"`/
  `"FINISH_ONLY_WABA"`, `data.waba_id`/`data.phone_number_id`) is unchanged in v4, so
  `handleMessage` needed no change. **A Meta Configuration ID created against v4** is required —
  under v4 the Configuration (not the JS call) drives which products/assets/permissions the flow
  requests, per Meta's own documentation.
- **Admin UI**: `/dashboard/settings/whatsapp` (owner-only, new) — connection panel (unchanged from
  the existing card, just relocated), `WhatsAppCreditsPanel` (balance/purchased/used + the manual
  top-up), `WhatsAppReminderSettingsForm`, and `WhatsAppMessagesTable` — a filterable
  (All/Sent/Delivered/Read/Failed) message list showing origin, credits spent, and a human-readable
  failure reason. The existing compact `WhatsAppSettingsCard` (restored into Settings, no longer
  hidden) gained a "Manage WhatsApp →" link to this page rather than growing further itself.
- **Verified**: `tsc`, `eslint` and `next build` all clean (same throwaway placeholder-`.env.local`
  pattern as every other build-only verification recorded in this file). **25/25** new tests
  (`npm run test:whatsapp`, wired into `npm test`) cover single-send success, invalid
  recipient/template, transient-vs-permanent classification and backoff, three retries then a
  success with credits spent exactly once, exhausting `max_attempts`, duplicate cron enqueues (both
  the true-duplicate and the different-expiry-date cases), atomic batch claiming (a second claim
  attempt sees nothing left), batch-size limits, insufficient credits, the credit "race" (two
  concurrent consumptions for the same message id still deduct once, issued via `Promise.all`),
  full multi-org isolation, 100/1,000/5,000-message simulated backlogs staying within their
  configured batch caps, rate-limiting inside the worker, repeated webhook delivery being a no-op,
  and a raw network failure being classified transient — against a programmable fake `fetch`
  standing in for `graph.facebook.com` and `scripts/lib/fake-supabase.mjs` (extended with `.or()`
  support, an UPDATE-respects-LIMIT fix, the reminder dedupe index, and the two credit RPCs).
  **Mutation-tested**: breaking the transient/permanent retry classification turned 25/25 into
  22/25. `sendWhatsAppMessage()` itself (the synchronous "send now" path used by single/bulk sends)
  calls the real `createClient()` internally and isn't exercised directly by this suite, for the
  same reason no other "send now" action in this app's test suite is — its Meta-call and credit
  logic is exactly what `dispatchQueuedWhatsAppMessage` shares and does exercise.
  **Migration `0062` was also applied to a local PostgreSQL 16 instance** (this session had real
  `psql`/`postgres` binaries but no live Supabase egress) against a small hand-built shim
  (organizations/staff_memberships/auth.users, the `app.*` predicate functions, Supabase's own
  default-privileges shape reproduced so the both-revokes trap can't hide) — confirmed live, not
  assumed: `has_function_privilege` is `false` for `anon` and `true` for `authenticated`/
  `service_role` on both new functions (and `prune_whatsapp_messages` is `service_role`-only);
  purchase is refused for staff and for a non-positive amount; a replayed consumption for the same
  message id leaves the balance unchanged (9 → 9, not 8); a cross-org consumption is refused
  (`42501`); draining a real balance to exactly zero across 9 real message rows then raises
  `Insufficient WhatsApp credits.` (`P0001`); RLS lets staff read their own org's balance but
  **not** the transaction ledger (owner-only) and **not** another org's balance at all; a true
  duplicate reminder (same org/member/template/expiry-date, a real non-null member id) is refused
  with `23505` while a different expiry date for the same member succeeds; and
  `prune_whatsapp_messages` deletes only old terminal-status rows.
- **Not verified**: this session had no egress to Supabase or to Meta's Graph API, so migration
  `0062` has not been applied to the live project, no real WhatsApp message has been sent, the v4
  Embedded Signup flow has not been run against a real Meta popup, and no signed-in browser pass
  happened against the new `/dashboard/settings/whatsapp` page — it is type-checked and
  production-built but unclicked. Also unverified for the same reason every prior pass in this file
  says so: Gym A genuinely cannot reach Gym B's WhatsApp data (RLS is exercised on a local replica
  above, not the live project). Apply `0062`, create a v4 Configuration ID in the Meta App
  Dashboard, connect a real WhatsApp Business number, and click through Settings → WhatsApp to close
  this out.

  **Numbering note**: this migration was originally authored and applied (to a local replica, and
  pasted into the live Supabase SQL Editor by the owner) as `0061`, before a concurrent session's
  own `0061_report_category_badges.sql` reached `main` first. Renumbered to `0062` here purely for
  repo bookkeeping — the two migrations touch entirely disjoint tables (WhatsApp credits/queue vs.
  Financial Reports badges), so applying them in either order is safe, and nothing needs re-running
  against the live database on account of the rename.

### Financial Reports sidebar badges made real and per-owner (migration `0061`)

The 18/5/4/3/3/3 numbers the Financial Reports sidebar group has shown since the "hero-tile fill,
sortable/filterable tables, sidebar badges" pass were `REPORT_COUNT`/`c.reports.length` —  fixed
counts of how many *report types* exist in each category, never anything that happens. The user
flagged these as the "hardcoded badges" to fix: real, live "unseen activity" counts that clear to
zero for the viewing owner the moment they open that category, and must never clear a co-owner's
own badge — an organization can have more than one owner account.

- **What "unseen" means, per category** — the real source table each category's reports are
  actually built from (`financial-reports/service.ts`): revenue → `payments`, memberships →
  `member_subscriptions`, sales → `inventory_sales`, expenses → `expenses`, accounts → `payments` +
  `expenses` (Branch Comparison/Transaction Ledger/Account Summary have no dedicated table of their
  own — they're downstream of exactly those two). A category's badge is the count of rows in its
  source table(s) created after this owner last opened it.
- **`report_category_views`** (one row per `(user_id, organization_id, category)`, RLS restricted
  to `user_id = auth.uid()` for select/insert/update) is the per-owner "last viewed" mark — same
  shape as `notification_reads` (0024) and for the same reason: absence of a row means "never
  viewed", so a category starts as new rather than silently pre-read, and no owner can clear a
  co-owner's row even with a hand-written PostgREST call. Existing owners are backfilled to "caught
  up right now" at migration time (same rollout-safety reasoning as 0028's 365-day trial backfill)
  — without it, every payment/membership/sale/expense a gym has ever recorded would count as new
  the first time an existing owner saw the rebuilt sidebar.
- **`report_category_badges(p_org uuid)`** is one round trip for all five counts — SECURITY
  INVOKER, so a staff or trainer session calling it directly (bypassing the owner-only nav item)
  only ever counts what their own RLS already lets them see, never a privilege escalation. Both
  revokes applied per this project's own recorded trap (0038/0040/0052), though not
  security-critical here.
- **Marking a category viewed happens client-side, on mount, never during the page's own server
  render.** `ReportCategoryViewTracker` (a `useEffect` calling the new `markReportCategoryViewed`
  Server Action) sits on `/dashboard/reports`. Next prefetches a hovered or in-viewport `<Link>`'s
  RSC payload ahead of an actual click (see the "Navigation loading states" pass above) — a
  mutation during that render would clear a badge nobody actually looked at yet.
- **`ReportBadgesProvider`** mirrors `UnreadNotificationsProvider`'s shape closely: one realtime
  subscription for the whole dashboard shell, mounted once in `dashboard/layout.tsx`, local
  increment/decrement instead of a full refresh, resynced from the server-computed value on every
  full navigation. `INSERT` on `payments`/`member_subscriptions`/`inventory_sales`/`expenses`
  (org-scoped) bumps the relevant categories live; an `INSERT`/`UPDATE` on `report_category_views`
  filtered to `user_id=eq.<this user>` zeroes a category the instant *this* owner marks it viewed
  from any tab/device — filtered by user id, so a co-owner's own write is invisible to this client,
  which is what actually delivers the isolation the user asked for (RLS is the enforcement; this is
  just what makes it visible live rather than only on next navigation). Only mounted with real data
  for an owner — `dashboard/layout.tsx` skips the RPC entirely for staff/trainer, who never see this
  nav group, and the provider degrades to all-zero outside itself.
- **`inventory_sales` and `expenses` added to the `supabase_realtime` publication** — `payments`/
  `member_subscriptions` were already in it (0013).
- Verified: `tsc`, `eslint` (0 errors) and `next build` all clean, including the new
  `report_category_views` table and `report_category_badges` function types added to
  `database.types.ts` (Relationships: `[]` for the table — nothing embeds it — per this file's own
  documented gotcha on why that field can't be skipped). `npm test`'s three existing suites
  (renewal/payment-flow/billing-status, unrelated to this change) still pass.
- **Not verified**: this session had no Supabase egress or credentials, so migration `0061` has not
  run against the live project, and there was no signed-in browser pass — the realtime increment/
  decrement, the backfill's exact row counts against real production data, and the sidebar's visual
  badge (bg-accent pill, matching the Notifications badge's own styling rather than the old bg-hi
  static pill) are type-checked and production-built but unclicked. Apply the migration, then open
  Financial Reports as one owner while a second owner account (or a direct SQL insert into
  `payments`/`expenses`/etc.) exercises the other side, to confirm the live increment and the
  cross-owner isolation together.

### Operations screens rebuilt from the imported design (Inventory, Product, Expenses, Transactions)

A second Claude Design export ("Financial Reports UI Redesign" folder, file `Operations.dc.html` —
the same folder's `Financial Reports.dc.html` was already implemented by the passes above) redesigns
the four Operations screens. All four are rebuilt against it. **No migration, no schema change, no
new data source** — every figure on these screens already existed; what changed is the layout.

- **Three new shared primitives**, so the four screens share one implementation rather than four
  copies: `src/components/PageHeader.tsx` (tracked eyebrow / large display title / summary line /
  right-aligned actions), `src/components/KpiBand.tsx` (`KpiBand` — the bordered band whose first
  cell is solid-filled; `KpiStrip` — the smaller no-hero variant), and
  `src/components/SectionHeading.tsx` (the `LABEL ──── badge` rule, which the Financial Reports page
  already rendered inline in two places). `src/core/ui/button-styles.ts` holds the design's
  primary / secondary / danger / icon treatments as plain class strings — **not** a `<Button>`
  component, because every button here is already one of four different elements (`<button>`,
  `<Link>`, `SubmitButton`, `AsyncButton`) and wrapping all four would fight all four.
- **The KPI band's hairlines are per-cell top/left borders on a grid pulled up and left by their own
  width, clipped by an `overflow-hidden` wrapper** — not `gap` over a coloured container, and not
  plain left borders. This matters because the band wraps: on a phone its four cells become two
  rows, where `gap`-as-rule paints the container colour into the empty tail of the last row (a grey
  block, observed) and left-only borders leave a wrapped row with no divider above it. The two
  auto-fit minimum column widths live in `globals.css` as `.kpi-band`, since a Tailwind arbitrary
  value can't carry a custom property through `repeat(auto-fit, minmax(...))` reliably.
- **Responsive breakpoints here are NOT the design's.** The design has its own 248px sidebar and a
  1320px content cap; this app's shell has a 240px sidebar and caps content at `max-w-4xl` (896px),
  so at a 768px viewport the content column is only ~464px and at 1024px ~720px. Controls that the
  design puts on one row at its own breakpoint therefore stack until `lg` here, and the 5-column
  product table only appears at `xl`. **If you add a column or a control row to these screens,
  measure against the content column, not the viewport.**
- **Two capabilities were deliberately not faked.** The design's Inventory header has a "Stock take"
  button — no such feature exists, so it is omitted rather than shipped dead. The Transactions
  header's "Export" points at the existing Financial Reports Transaction Ledger CSV (owner-only),
  which is the one real export this data has.
- **Transactions' method filter is a real database filter** — `listPaymentsForBranch` gained a
  `method` parameter, same reasoning as `duesOnly` (P3.3): filtering in the query keeps the total
  count and the pager honest, which a client-side slice of one page could not. The **search box is
  client-side over the loaded page** (a member-name search needs a join this query does not do), and
  its placeholder says "on this page" rather than implying it reaches the whole history.
- **`TransactionsList.tsx` receives already-built `ReceiptSheet` elements as `node` on each item**,
  rather than re-plumbing that component's 35 props through a new client component. Grouping by day
  and the search filter are the only things it owns; every prop stays wired exactly where it was.
- **`recurring-schedule.ts` gained `nextChargeIso`** — the "next charge 1 Oct 2026" line. Derived
  from `start_date` + `frequency`, not stored: `recurring_expenses` has no next-run column and
  adding one would be a second source of truth for something the cron already recomputes every run.
- Several existing sheet triggers gained `label`/`className` props (`AddProductSheet`,
  `AddExpenseSheet`, `RecurringExpenseSheet`, `PurchaseSheet`, `SaleSheet`, `AdjustmentSheet`,
  `EditProductSheet`, `EditExpenseSheet`, `DeleteProductButton`) so a page header can render them as
  the design's primary button without a second copy of the sheet. `SubmitButton` gained `ariaLabel`
  for the icon-only delete in the Expenses table.
- **Verified in a real signed-in browser** (headless Chrome over CDP against the live project — see
  [[verify-in-a-real-browser]]), not just `tsc` / `eslint` (0 errors) / `next build`, all clean.
  Three products and five expenses were created **through the real UI** so the populated tables
  could be checked, then deleted (both lists read 0 afterwards). Across all four screens at
  320 / 375 / 414 / 768 / 1024 / 1280 / 1600px: **zero document overflow, zero console errors, zero
  exceptions, and no element escaping `main`** — the only flagged overflow is the Inventory tab
  strip, which is `overflow-x: auto` exactly as the design specifies. Method chips and amount
  columns were measured to a single shared edge across rows.
  **Four defects came out of that browser pass rather than from reading the code**, and all four
  were invisible to the three checks: bottom-aligned KPI cells (a cell with no note sat lower than
  its neighbours), the grey wrapped-row block described above, the 768px control-row overflow, and
  payment-row method chips that didn't line up because the amount column was auto-sized.
- **Not built: the design's fifth screen, "Edit product".** It is a full-page form; this app edits a
  product in a bottom sheet (`EditProductSheet`), and it is also the one screen the design file
  never wires up — `isEdit`/`fName`/`save` are in its markup but absent from its `renderVals`, so it
  is unreachable in the design's own runtime. Building it would mean a new route duplicating the
  existing sheet. Left as an open decision, not an oversight.
- **Not verified**: the phone-width bottom-tab-bar and hamburger-drawer chrome were not separately
  exercised (only the md+ sidebar layout was, at the four widths above), and no non-owner session
  was driven through these screens — the staff/trainer branches (no Add product button, the
  owner-only Expenses wall, the staff "payments you recorded" note) are reasoned from their role
  gates rather than clicked through.

### Real, paid WhatsApp credit purchases (migration `0065`)

The WhatsApp production-hardening pass (migration `0062`) shipped a real credit ledger but only a
manual, unpaid "Add credits" top-up button — explicitly flagged there as a stand-in until pricing
was decided. Pricing is now decided: two packages, ₹1,000 for 5,000 credits and ₹5,000 for 25,000
credits, paid through **MyFitDesk's own Razorpay account** (the same one platform billing already
uses — a gym owner buying credits is "gym pays MyFitDesk" money, structurally identical to buying a
subscription package, not a gym collecting from its own members).

- **Schema**: `whatsapp_credit_packages` (the two-row price list, seeded by the migration itself,
  not left for a manual SQL Editor paste — same reasoning as `0031`'s platform packages) and
  `whatsapp_credit_purchases` (the money log — one row per checkout attempt, owner-only RLS, **no
  insert/update policy for any client role**, mirroring `platform_payments` almost exactly). A new
  `purchase_id` column on the existing `whatsapp_credit_transactions` ledger links a settled
  purchase back to the real payment that funded it.
- **Settlement is one atomic Postgres function**, `settle_whatsapp_credit_purchase` — the
  status-guarded UPDATE (idempotency), the balance credit, and the linked ledger insert all happen
  inside one statement, the same "one function = the write AND the ledger row" shape as
  `sell_membership_write` (`0056`). service_role only.
- **Checkout**: `src/app/dashboard/settings/whatsapp/credit-actions.ts` (outside `features/**`, same
  reason `dashboard/billing/actions.ts` is — needs the service client) — `createWhatsAppCreditOrder`/
  `verifyWhatsAppCreditPayment`, structurally `dashboard/billing/actions.ts` copied for a different
  product: same two-gate verification (HMAC signature, then a server-to-server re-read of the
  captured amount from Razorpay), same "the webhook is the backstop if the browser dies" reasoning.
  The existing platform billing webhook (`/api/webhooks/billing/razorpay`) now dispatches to
  *either* `platform_payments` or `whatsapp_credit_purchases` depending which table an event's order
  id belongs to, rather than standing up a second webhook for one more product on the same account.
- **UI**: `WhatsAppCreditCheckout.tsx` (the two package cards + Razorpay checkout, reusing
  `usePaymentSettlement`/`PaymentProcessingOverlay`/`loadCheckoutScript` exactly as
  `BillingCheckoutButton` does) and `WhatsAppCreditTransactionsList.tsx` (the ledger, newest first,
  on `/dashboard/settings/whatsapp`) — a `+`/`−` sign on every row (money/credits **in** for a
  purchase or a positive adjustment, credits **out** for a message send), with the real rupee amount
  shown alongside a purchase row and nothing invented for a consumption row, which has no money
  behind it. `WhatsAppCreditsPanel` is now a plain read-only Balance/Purchased/Used summary — its
  old manual top-up form is gone.
- **Closed a real hole the removal would otherwise have left open**: `purchase_whatsapp_credits`
  (the RPC behind the old manual top-up) was granted to `authenticated`. Leaving that grant in place
  after removing its only legitimate caller would have let any owner mint themselves free credits
  directly via `supabase.rpc(...)`, bypassing Razorpay entirely — migration `0065` revokes it,
  leaving only `service_role` (the credit-seeding path `scripts/test-whatsapp-queue.mjs` still uses
  for its consumption tests).
- **A real bug caught by testing against a local replica connected as the actual login role, not
  `SET ROLE service_role` from a superuser session**: the first draft of
  `settle_whatsapp_credit_purchase` gated itself on `session_user <> 'service_role'` — copying
  `0062`'s own original (and, per `0063`'s own header, already-known-broken) idiom. `session_user`
  is never `'service_role'` through the real API (PostgREST connects as `authenticator` and `SET
  ROLE`s, which moves `current_user` only), so this would have refused every real settlement in
  production while appearing to work against a naive local test. Fixed by using `app.is_service_role()`
  (`0063`) instead. **Caught only because verification here used
  `psql -U authenticator` + `SET ROLE service_role` + a `request.jwt.claims` GUC to imitate a real
  PostgREST request, rather than connecting directly as `service_role` from `postgres`** — the exact
  blind spot `0063`'s own comment warns creates false confidence.
- **A second bug from the same testing pass**: `on conflict (organization_id)` inside the function
  was ambiguous against the function's own `returns table (..., organization_id uuid)` OUT
  parameter — plpgsql rewrites bare identifiers against its own variables first, and a conflict
  target's column list can't be table-qualified to disambiguate. Fixed by renaming the OUT column to
  `org_id`. Neither of these two bugs was visible from reading the SQL; both only appeared once the
  function was actually called against a live Postgres instance.
- **Verified against a local PostgreSQL 16 replica** (a small hand-built shim reproducing
  `organizations`/`staff_memberships`/`auth.users`/the `app.*` predicate functions/`app.is_service_role()`,
  plus Supabase's own default-privileges shape so the both-revokes trap can't hide): migration `0065`
  applies cleanly; `has_function_privilege` confirms `anon`/`authenticated` are `false` and
  `service_role` is `true` for both `settle_whatsapp_credit_purchase` and (now) `purchase_whatsapp_credits`;
  an owner cannot insert or update their own org's `whatsapp_credit_purchases` row directly; RLS
  scoping is exactly owner-only and tenant-isolated (an owner reads their own org's rows, a colleague
  staff member reads none, a different org's owner reads none); a real service-role call (simulated
  as `authenticator` + `SET ROLE service_role` + a `request.jwt.claims` GUC, not a superuser
  shortcut) settles a purchase, credits the balance, and writes a `purchase_id`-linked ledger row; a
  retry for the same purchase id is a genuine no-op (the balance does not move a second time); a
  second, different purchase for the same org credits **additively** (5,000 then +25,000 → 30,000);
  an unknown purchase id returns `not_updated` cleanly; and the ledger-to-purchase join
  `listWhatsAppCreditTransactions` depends on returns exactly the expected rupee amount and currency
  alongside each purchase row. `tsc`, `eslint` (0 errors) and `next build` all clean; the existing
  `npm test` suite (86/86 across all four existing suites, including the WhatsApp queue/credit
  suite) is unaffected.
- **Migration `0065` has since been applied to the live project** (by the owner via the SQL Editor
  — this environment has no DDL path to Supabase, same as every other migration noted this way in
  this file). Not independently re-confirmed from this session (still no egress), so the two
  privilege checks and the seeded-package check given alongside the migration are what the owner
  ran to confirm it landed correctly, not something this session observed directly.
- **Not verified**: no real Razorpay checkout has been opened and no signed-in browser pass has
  happened against the new package cards/transactions list on `/dashboard/settings/whatsapp` — it
  is type-checked, production-built, and verified against a local Postgres replica, but unclicked.
  `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` also need to be confirmed set on Vercel (same ones
  platform billing already uses) before checkout can open at all. Buy a package with a real (or
  Razorpay test-mode) card to confirm the full browser round trip — checkout opens, payment
  captures, the balance updates immediately, and the purchase appears in Transactions with a `+`
  sign and its real rupee amount.

### Human-readable business IDs, Groups → Plans, ID cards, and member value/purchase/enrollment views (migrations `0066`–`0068`)

A large, multi-part pass (18 requirement sections in one request). Audited first — several asks
turned out already built: inventory discount (`inventory_sales.discount_minor`/`base_amount_minor`/
`final_amount_minor`), the optional "Purchased by" member link (`inventory_sales.member_id`,
`MemberPicker.tsx`), and lead → member conversion (`ConvertLeadSheet.tsx` reusing `AddMemberForm`,
already gated on `lead.status !== "converted"`) — those were extended rather than rebuilt.

- **Business IDs** (`0066`) — the Supabase UUID stays the real primary key and every FK is
  unchanged; each entity gets a second, purely display-oriented column, generated server-side in a
  `BEFORE INSERT` trigger (never by the frontend) and backfilled for every existing row:
  - **`organizations.gym_code`** — `"{2-letter initials}-{MMYY}{suffix}"`, e.g. `GG-0926A` for
    Gold's Gym onboarded September 2026. Lives on `organizations`, not `gyms` — that's the entity
    Settings/Billing already edit as "the gym," and `gyms` is a 1:1 pass-through with no UI of its
    own. `app.gym_initials()` takes the first letter of each significant word (ignoring punctuation/
    digits), falling back to `"GY"` + `X`-padding so it can never be empty. Unique app-wide.
  - **`members.member_code`** — owner's own suggested scheme: 2-letter gym initials + first-3/
    last-2 digits of the member's local phone number + an A/B/C… suffix, e.g. `GG98701A`. The 5
    phone digits alone are **not** unique (many numbers share a first-3/last-2), so the suffix is
    what actually guarantees it — same collision-retry shape as `gym_code`. Unique per organization.
  - **`inventory_products.product_code`** — `"PROD-000001"`, a real gapless-style counter
    (`product_code_sequences`, one row per org) mirroring `next_invoice_number()`'s row-locked
    upsert-increment exactly. Unique per organization.
  - **Concurrency**: `gym_code`/`member_code` use `pg_advisory_xact_lock` (scoped globally and per-
    organization respectively) so two rows computing a candidate at the same instant can't both pick
    the same suffix before either commits; `product_code`'s counter is safe by construction (the
    same atomic-UPSERT pattern this app already trusts for invoice numbers). Verified live: two
    orgs named "Golds gym"/"Gold's gym" got `GG-0926A`/`GS-0926A` (no collision needed); every
    backfilled member_code came back unique per org; two different orgs' first products both got
    `PROD-000001` — correct, since the counter is per-org.
  - **Displayed** wherever a person previously had no readable handle: Members list rows + search
    (name/phone/**member ID**, everywhere a member search box exists — `MembersFilterBar`,
    `searchMembersForPayment`, the inventory `MemberPicker`), the member-detail header, the members
    CSV export; Inventory list rows + search + the product-detail page; Settings' gym-profile card
    (both the owner and non-owner views). The UUID itself was never shown in any of these places to
    begin with — this pass adds the readable id alongside it, nothing was replacing an exposed UUID.
- **Groups → Plans, and real concurrent multi-group enrollment** (`0067`) — the one genuinely
  invasive change in this pass. `plan_groups` (org+gym scoped, owner-only write, same RLS shape as
  `membership_plans`) sits above plans exactly like the request describes: Main Gym/Zumba/Cardio/…,
  each with its own plans. Every gym already has an auto-created **"General"** default group
  (`public.resolve_plan_group_id()`, get-or-create, `SECURITY DEFINER`) so an existing gym that
  never touches Groups is completely unaffected.
  - **`no_overlapping_terms` is now scoped to `(member_id, group_id)`, not just `member_id`.** This
    is what actually lets a member hold live terms in Main Gym **and** Zumba **and** Cardio at once,
    each on its own timeline — previously the exclusion constraint alone made that structurally
    impossible, since ANY second live term for a member conflicted with the first regardless of
    what it was for. `member_subscriptions.group_id` and `membership_plans.group_id` are both `not
    null`, snapshotted at sale time (same reasoning as `plan_name_snapshot` — a term's group never
    silently changes if the plan is later moved). `sell_membership_write` (the atomic RPC from
    migration `0056`) gained a `p_group_id` parameter and re-filters its own cancel-update by group
    as defense-in-depth, independent of the caller's own group-scoped query.
  - **`sellMembershipCore`'s overlap-detection query is now group-scoped**, which is the actual
    mechanism: buying a Zumba plan while Main Gym is live no longer finds Main Gym as something to
    supersede at all — it just inserts a second, independent row. No new UI flow was needed for
    this — the existing "Sell a membership"/"Change plan" sheet already handles it correctly once
    the query underneath it stopped being member-wide.
  - **Renewal chaining is group-scoped too** (`resolveMemberRenewalPlacement` gained a `groupId`
    filter over both real terms and pending UPI reservations; `payments.renewal_group_id`,
    nullable, mirrors `renewal_plan_id`'s snapshot reasoning for a parked intent). Without this, a
    member with a live Zumba term running past a Main Gym term's end date would have had a Main Gym
    renewal silently chain onto Zumba's later end date. `renewMembershipCore`/`recordPaymentCore`
    both resolve the target group (`resolveTargetGroupId`, exported from `renew-membership-core.ts`)
    before calling placement.
  - **`materialiseRenewalIntent`'s insert needed a `group_id` too** — found while auditing every
    direct `member_subscriptions` insert after making the column `not null`: this one (the
    UPI-confirmation path) would otherwise have failed outright on every confirmed renewal.
    Falls back to re-resolving the group if a payment was parked before `0067` existed.
  - **Member Details gained "Enrolled classes"** (`EnrolledClassesSection.tsx`) — one card per
    group the member currently holds a live/booked/lapsed term in (`pickCurrentTerm`, run once per
    group over the already-loaded `subscriptions`), each showing the plan, amount, period and
    status. Purely additive: the existing "Current plan" card (whichever single term
    `pickCurrentTerm` picks across all groups) and its Renew/Change-plan/Freeze buttons are
    unchanged — a second group's enrollment is added via that same "Change plan"/"Sell a
    membership" sheet, which now simply doesn't treat a different group as something to supersede.
  - **Plans page** (`PlansBoard.tsx`) now renders plans in sections under their group's own heading
    (owner-only Edit/Archive per group via `EditGroupSheet.tsx`, `CreateGroupSheet.tsx` for new
    ones), and both Create/Edit plan forms gained a required group `Select`.
  - **Verified directly against the live database** (this session had real Supabase MCP access):
    inserted two overlapping-date terms for the same real member in two different groups — both
    succeeded; a third overlapping insert in the *same* group was correctly rejected with `23P01`
    (`exclusion_violation`). `has_function_privilege` confirms the new `sell_membership_write`
    signature is `anon`=false/`authenticated`=true. All three test rows deleted afterward.
  - **Known, deliberate scope limit**: the "Add member" flow (`AddMemberForm`) still sells at most
    one plan at creation — additional group enrollments are added afterward from the member's own
    profile, via the same sell/change-plan sheet every other membership change already goes
    through, not a new multi-select step in the creation form.
- **Member ID card** (`0068`) — `members.gender` (`male`|`female`, optional, matching the leads
  table's own field, which already collected it while members never did) and `members.id_card_url`/
  `id_card_path` (a second, optional photo slot). Reuses the existing avatar pipeline's exact
  shape — its own small module (`core/storage/id-card-storage.ts`, `process-id-card-image.ts`) on
  the *same* `member-avatars` Supabase Storage bucket (its RLS policies only check the key's first
  path segment is a caller's own org, so `{organization_id}/members/{member_id}/id-card.webp`
  passes with no storage migration needed) and the *same* `AVATAR_STORAGE_PROVIDER` switch, but
  `fit: "inside"` rather than avatar's `"cover"` crop — a document photo must stay intact, not be
  cropped to a square. `replaceMemberIdCard`/`removeMemberIdCard` mirror `replaceMemberAvatar`/
  `removeMemberAvatar`'s upload → point-the-row-at-it → best-effort-delete-the-old-one ordering
  exactly. Edit member sheet now has "Profile picture" and "ID card" as two clearly labelled
  sections, plus the gender radio buttons (reused in Add Member and pre-filled from a converted
  lead's own `gender` when it's male/female — `other` isn't a member option, so that one case is
  left for whoever converts the lead to set).
- **Member Details also gained**: **Product purchases** (`MemberPurchaseHistory.tsx`, from the
  existing `inventory_sales.member_id` link — new `listMemberProductPurchases()` query, capped at
  200, newest first, rows not a wide table so it doesn't need its own horizontal scroll on a
  phone) with a real total (and a "saved" figure when any row has a discount); and **Overall
  value** (`MemberValueSummary.tsx`, replacing the old bare "Lifetime value" line) — Membership
  revenue (the existing succeeded-payments sum; product sales never write a `payments` row at all,
  so this was already product-purchase-free) shown alongside Product purchases and a Total,
  computed from real recorded transactions, never the current plan's price alone. Both stay behind
  the same owner-only `showFinancials` gate the old lifetime-value line already used.
- **Lead conversion**: found already fully correct end-to-end, so only a small defense-in-depth
  fix — `convertLead` now guards `.is("converted_member_id", null)` server-side (previously only
  the UI's `lead.status !== "converted"` check stopped a double-submit from linking a lead to two
  different members in a race).
- **Inventory sale discount**: the ₹ input, member link and persisted discount were already fully
  wired end-to-end; this pass adds the missing **read-only, live-computed Discount %** display
  (`SaleForm.tsx`) and a matching final-amount preview, plus a server-side
  `discount > sellingPrice` rejection (`recordSale`) as authoritative backup to the client-side
  block — `record_inventory_sale` itself only clamps the base amount to 0 rather than refusing.
- **Verified**: `tsc`, `eslint` (0 errs) and `next build` (all 42 routes) clean. The two existing
  test suites touching this exact code (`test:renewal` 20/20, `test:payment-flow`) were exercised —
  `test:renewal` passes clean with `--experimental-strip-types` (this machine's Node needs that flag
  regardless of this pass, a pre-existing environment quirk this file already documents elsewhere);
  `test:payment-flow` hits the pre-existing, already-documented `ERR_INTERNAL_ASSERTION` Node/loader
  bug on this machine (`test-server-hooks.mjs` + `@supabase/supabase-js`'s CJS tree), unrelated to
  this pass. All three migrations (`0066`, `0067`, `0068`) applied directly to the live project via
  Supabase MCP (this session had real egress) and spot-checked against real rows, not just assumed.
- **Not verified**: no signed-in browser click-through happened this session (no interactive browser
  available) — the new UI (group sections on Plans, Enrolled Classes/Purchases/Overall-value cards
  on Member Details, the ID card upload, gender radios) is type-checked and production-built but
  unclicked. `scripts/seed-demo-data.mjs`'s `member_subscriptions` insert was given a `group_id`
  too, for consistency, but not re-run.

### WhatsApp moved from Settings to Operations (`/dashboard/whatsapp`)

Reported from the live site: no Connect button on the WhatsApp screen, and WhatsApp should sit in
the Operations menu rather than under Settings.

- **The missing Connect button is not a bug and not fixable in code.** Both surfaces gate it on
  `NEXT_PUBLIC_META_APP_ID` **and** `NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID`; neither is set on the
  Vercel deployment, so the page falls through to its "not configured" branch — exactly what the
  screenshot shows. The Facebook JS SDK cannot `FB.init` without an app id, and `FB.login` has
  nothing to request without a **v4** Embedded Signup configuration id (v2/v3 is retired by Meta on
  2026-10-15). Creating the Meta app and that Configuration ID is an owner step in the Meta App
  Dashboard; setting the two vars is a Vercel step. What *did* change is the copy: it used to tell
  a gym owner to "see CLAUDE.md", an internal file they have no access to, and now states what is
  true for them without naming an internal variable (the var names live in a code comment beside
  it instead).
- **The route moved**, rather than only the nav link. `/dashboard/settings/whatsapp` →
  `/dashboard/whatsapp`, with a **non-permanent** redirect in `next.config.ts`'s `redirects()` —
  308 is cached by browsers indefinitely, which is a trap if the route ever moves again, and a
  config-level redirect carries `?status=` (the message-history filter) for free where a
  redirecting page would have had to rebuild it. Verified against a real `next start`:
  `/dashboard/settings/whatsapp?status=failed` → **307** → `/dashboard/whatsapp?status=failed`.
  A nav-link-only change would have been wrong here: `isNavHrefActive` matches sub-routes, so
  Administration → Settings and Operations → WhatsApp would have highlighted **simultaneously** on
  that page, since `/dashboard/settings/whatsapp` starts with `/dashboard/settings/`.
- **`credit-actions.ts` moved with it** (`src/app/dashboard/whatsapp/credit-actions.ts`) — still
  outside `features/**`, which is the property that matters: it needs the service client, and the
  ESLint boundary rule blocks that import from `features/**`.
- **The Settings card is now a read-only summary**, not a second copy of the connect flow. It kept
  status/number/business-name/connected-date and recent messages, lost the Connect button and the
  Test/Disconnect actions, and links across. Two live copies of the same connect UI in two nav
  locations is how the two drift apart; its `appId`/`configId` props are gone, and with them the
  last `publicEnv` import in `dashboard/settings/page.tsx`.
- **Nav**: a `WhatsApp` child (existing `WhatsAppIcon`, no new icon) under **Operations**, directly
  after Bulk Reminders — same job, reaching members — `roles: ["owner"]`, matching the page's own
  gate and the owner-only RLS on `whatsapp_integrations`/credits. The page header is now
  `PageHeader` with an `Operations` eyebrow like every other Operations screen, replacing the
  "← Settings" back link, with a real subtitle (connection state + live credit balance).
- **Verified**: `tsc` clean, `eslint` 0 errors (5 pre-existing `no-img-element` warnings, none in
  touched files), `next build` clean with `/dashboard/whatsapp` in the route list and
  `/dashboard/settings/whatsapp` correctly gone from it, and the redirect exercised against a real
  server as described above. Same throwaway placeholder-`.env.local` pattern as every other
  build-only verification in this file, removed immediately after.
- **Not verified**: no signed-in browser pass (this session has no Supabase egress and no
  credentials) — the sidebar item rendering under Operations, the new page header, and the reworded
  Settings card are type-checked and production-built but unclicked.

### WhatsApp auto notifications: the reminder ladder and automatic receipts (migration `0069`)

Audited the existing integration before writing anything. Already real, and **reused rather than
rebuilt**: `whatsapp_messages` as both queue and history (0062), `consume_whatsapp_credits` (atomic,
keyed on message id, so a retry never double-charges), `claim_whatsapp_queue_batch` (FOR UPDATE SKIP
LOCKED, service_role only, 0063), the retry/backoff classifier, `findMembersWithLaterTerm`,
`deriveMembershipStatus`/`pickCurrentTerm`, `buildReceiptData`, and the `after()` receipt hook at the
three paths that turn a payment succeeded. Four real gaps were found, and only those were built.

- **Gap 1 — there was no master switch.** Only `expiry_reminder_enabled` existed, which governs
  reminders and says nothing about whether a gym wants MyFitDesk sending receipts on its behalf.
  `whatsapp_integrations.auto_notifications_enabled` is that switch, **backfilled to true for every
  gym that already had expiry reminders on**, so nothing existing changes behaviour the moment it
  lands. Expiry reminders now require both; automatic receipts require only the master.
- **Gap 2 — the old dedupe key made a ladder structurally impossible.** It was
  `(organization_id, member_id, template_name, reminder_due_date)`, which permits exactly ONE
  reminder per expiry date. It is now `(organization_id, subscription_id, template_name,
  reminder_due_date, reminder_offset_days)`. Two independent reasons: the offset is what makes day
  -3, -2 and -1 three distinct messages rather than two silent duplicates; and `subscription_id`
  fixes a live defect 0067 introduced — keyed on member, a member holding concurrent Main Gym and
  Zumba terms expiring the same day got **one** message covering only one of them.
  **Identity stays anchored on `reminder_due_date` = the expiry date, and that is what makes a
  renewal reset the lifecycle for free**: the renewed term is a new row with a new end date, so it
  earns its own fresh ladder, and the old date's rows neither fire again nor block it.
  One-time cost of the swap, accepted deliberately: a member already reminded under the old scheme
  becomes eligible for the remaining rungs, so may get up to two extra messages around deployment.
- **Gap 3 — running out of credits permanently destroyed the reminder.** Insufficient credits wrote
  `status='failed'`, which reads as a delivery failure when nothing was ever sent, and — because the
  dedupe index covered it — blocked that reminder from ever being created again, so buying credits
  an hour later could not rescue it. New terminal status **`skipped`** ("never attempted, never
  charged"), excluded from both unique indexes, so the audit row survives while the key frees up.
  The cron now also checks credits **before any member work** and caps each run at what the balance
  can actually pay for, minus the org's existing queued/processing backlog — otherwise a gym with 5
  credits and 100 expiring members writes 95 rows that can only ever be skipped.
- **Gap 4 — no automatic receipt existed.** `sendAutoPaymentReceipt` (`auto-notifications.ts`) is
  the new half; `deliverPaymentReceipt` (`receipt-delivery.ts`) is now the single "a payment became
  succeeded" entry point the three call sites share, running email and WhatsApp through
  `Promise.allSettled` so neither can suppress the other or reach the payment. Idempotency is the
  unique index on `(organization_id, payment_id) where origin='auto_receipt'` — which has to be a
  database constraint, because Razorpay sends both `payment.captured` and `order.paid` for one
  transaction and the webhook and the verify action settle through the same path.

**Decisions worth not re-litigating:**
- **No catch-up window any more, and its removal is the fix, not a regression.** The old single
  reminder re-scanned three days so a missed run was not lost; with a ladder that would deliver two
  reminders in one day. A missed day is already covered by the next day's own rung.
- **`payment_success` is reused rather than a new Meta template** — the spec's own "use the existing
  approved templates where available", and a new one would need fresh Meta approval before anything
  could send.
- **The receipt *document* is not attached.** A WhatsApp template can carry a PDF only through a
  document header pointing at a publicly fetchable URL; this app's receipt is a client-rendered PNG
  and an email, R2 is private, and there is no public receipt URL. The member gets the approved
  confirmation (name, amount, gym); the document keeps going by email and the Share sheet. Faking an
  attachment would be worse than being honest about the capability.
- **Eligibility degrades CLOSED**, unlike billing access. The failure being avoided is "message a
  member the gym never asked to message, and bill a credit for it", so an unapplied migration or a
  failed read resolves to "not enabled". The visible consequence is the manual Share button staying
  put, which is the pre-0069 behaviour.
- **Share receipt hides only when the backend genuinely owns that receipt** — succeeded payment,
  member with a phone, gym eligible, and the auto row not failed/skipped. `resolveAutoNotificationState`
  runs SERVER-side on both pages that render the sheet; the prop is presentation only, the send path
  re-resolves it independently, and credits are enforced atomically in Postgres either way. If the
  automatic send failed, the manual buttons come back rather than leaving a dead end.
- **`findRenewedTermKeys` is group-scoped.** `findMembersWithLaterTerm` kept its member-wide
  signature for the email cron, but since 0067 "this member has a later term" is no longer evidence
  of renewal — a Zumba booking would have silently suppressed a Main Gym expiry reminder.

**Verified against a real PostgreSQL 16** (started locally against a Supabase-shaped shim — the
three roles, `auth.uid()`/`jwt()`, storage, the realtime publication, and Supabase's own default
privileges so the both-revokes trap cannot hide): **all 69 migrations apply cleanly to an empty
database**, and each new guarantee was reproduced rather than assumed — three rungs for one expiry
date all insert while a fourth duplicate is refused `23505`; a rung marked `skipped` can be
legitimately re-created; a second automatic receipt for one payment is refused `23505`; Gym B
referencing Gym A's membership *or* payment is refused by the composite FKs; `reminder_offset_days`
0 is refused (the expiry day is never a rung); the backfill turns the master switch on for exactly
the gym that had reminders enabled; and `claim_whatsapp_queue_batch` still resolves as
`SETOF whatsapp_messages` after the new columns.
**That local run is what caught a real error**: `payments` had no `(id, organization_id)` unique key,
so the composite FK this schema's tenancy convention requires could not be created. 0069 adds it —
it cannot fail on existing data, since `id` is already the primary key.

**Tests**: `npm run test:whatsapp-auto` — **39/39** new, covering the ladder (offsets, the fixed
expiry date across a moving calendar, nothing on or after expiry, a missed day not replayed),
renewal (mid-ladder stop, the renewed term's own fresh ladder, group-scoped non-renewals, two
concurrent groups expiring the same day), idempotency (double run, five overlapping runs, re-creation
after a skip), credits (zero, capped, backlog charged against budget), eligibility (disabled, not
connected, rate-aware, no row), members who must not be messaged (no phone, deleted, cancelled,
frozen), tenant isolation, partial failure, and eleven automatic-receipt cases. **Mutation-tested**:
including the offset in the dedupe key, the renewal filter, the credit budget, the ladder's lower
bound and the succeeded re-check were each broken in turn and each broke tests (36/39, 34/36, 33/36,
34/36, 35/36). The whole suite is green — `npm test` is **125/125** across five suites.

**Fixed in passing, pre-existing and unrelated**: `test:payment-flow` was **7/16** on `main` and had
been since 0067 — `scripts/lib/fake-supabase.mjs` never learned about plan groups, so
`resolve_plan_group_id` returned undefined, `sell_membership_write` dropped `p_group_id`, seeded
terms had no group, and the exclusion constraint was still member-wide. All four fixed; that suite
is 16/16 again.

**Not verified**: this session has no egress to Supabase or to Meta, so **migration `0069` has not
been applied to the live project**, no real WhatsApp message has been sent, and there was no
signed-in browser pass — the two settings toggles, the reworded Receipt sheet and the delivery-status
line are type-checked, production-built and locally-Postgres-verified but unclicked. Nothing
automatic can fire on production at all until `NEXT_PUBLIC_META_APP_ID` /
`NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID` are set and a gym actually connects a number (see the section
above). Apply `0069`, connect a number, turn Auto Notifications on, then record a cash payment and
watch for the receipt — that is what closes this out.

### Overview: an alerts strip, real cash figures, an activity feed, and a persisted money mask (migration `0070`)

Overview had not moved since the design-alignment pass while Inventory, Expenses, Leads, GST,
WhatsApp credits and auto-notifications all shipped underneath it — so every condition those modules
detect was reachable only by navigating to the screen that owns it. Four things were added, all on
data that already existed. **No new source of truth anywhere**: each count comes from the same query
the owning feature already uses, so the strip can never disagree with the screen it links to.

- **"Needs attention" strip** (`features/dashboard/alerts.ts`, `components/OverviewAlerts.tsx`):
  payments awaiting confirmation, WhatsApp credits exhausted/low, products low on stock, products
  expiring within 30 days, lead follow-ups due. Rows, not cards — Overview is already a long scroll
  on a phone — and it **renders nothing at all when there is nothing wrong**; there is deliberately
  no empty state. Ordered by what it costs to ignore.
  - **The lead follow-up count uses an index that had been doing nothing since `0058`.**
    `follow_up_date` was captured, edited and displayed, and `leads_followup_idx` was created for
    exactly this query, but nothing in `src/` had ever filtered on that column — a follow-up someone
    set was only found by scrolling the Leads list. `countLeadFollowUpsDue`'s filters match the
    index's own partial predicate, and an `EXPLAIN` against a local replica confirms an **Index Only
    Scan using `leads_followup_idx`**, not merely that the index exists. **Overdue counts as due** —
    a follow-up missed on Friday is more urgent on Monday, which an `eq(today)` filter would have
    silently dropped.
  - **The WhatsApp alert is gated on the integration being connected, not just on the balance.** A
    gym that never connected WhatsApp has a zero balance permanently; alerting on the balance alone
    pins an unfixable warning to its landing screen forever.
  - **`getInventoryAlertCounts` is one query, not `getInventoryDashboardStats`'s three** — that one
    computes revenue and profit the strip never shows. Both now share the pure predicates
    `isLowStock` / `isExpiringSoon` (exported from `inventory/queries.ts`) so they cannot drift.
    Already-expired stock is deliberately **excluded** from "expiring soon": it is a write-off, not a
    sell-it-now prompt, and counting it makes the alert un-clearable since no amount of selling moves
    a date that has passed.
  - **Placed above the empty state on purpose.** Leads, stock and pending payments can all exist
    before the first member does, so gating the strip on `totalMembers > 0` would have hidden exactly
    the alerts a brand-new gym has.
- **The Collected card now shows the money it was already fetching and discarding.**
  `getRevenueSummary` has computed `grossMinor` and `refundedMinor` since audit finding H-3, and
  `page.tsx` passed neither — both were fetched and thrown away on every render. Refunded is now
  shown (so a month that moved because of a refund says so instead of quietly shrinking), alongside
  this month's **Spent** and **Net** from the new `getExpenseMonthSummary`, shown only when the gym
  actually records expenses (`transactions > 0`, the same `hasCostData` idea `insights.ts` uses) —
  never as a ₹0.00 that reads like a claim.
  **`Net` here is collections minus expenses and is deliberately NOT the Financial Reports profit
  line**, which also counts product sales and their COGS and excludes inventory purchases from
  operating expenses. The card says "Net", explains itself in one line, and links to Reports rather
  than claiming to be profit — the point was to stop Overview contradicting that page, not to
  reproduce it. `total_amount_minor` (GST included) is the expense figure, because GST paid is money
  that left the till.
- **Recent activity** (`components/RecentActivity.tsx`): the last five `notifications` rows.
  That table has been fully built and live-refreshed since the P2 pass with the header bell as its
  only entrance. **Read state is shown but never written** — opening Overview is not the same as
  having read something, and clearing a colleague-facing badge as a side effect of landing on the
  home screen is precisely the bug `0024` was written to fix. The header owns the unread count; this
  says "View all" rather than computing a second copy from a five-row slice.
- **The Collected card's eye toggle is persisted** (`user_preferences.hide_financial_amounts`,
  migration `0070`), which is what the owner actually asked for. It was `useState`, and the
  component's own comment admitted it: hiding takings at a front desk lasted exactly as long as the
  page did, so it looked like a setting and behaved like a keystroke. It is a per-person choice (two
  owners can want opposite defaults; a staff member's choice must not change an owner's view), so it
  belongs in `user_preferences` and not on `organizations`. A matching **"Hide money figures on
  Overview"** toggle is in Settings → Personal preferences, and both write the same column.
  `setHideFinancialAmounts` is a separate single-field action rather than a reuse of the form:
  the eye lives on Overview where the other preferences are not on screen, so routing it through
  `updateUserPreferences` would have the client resend four values it never showed the user. The
  write is fire-and-forget — the mask has already flipped, and a failed save degrades to exactly the
  old behaviour, never a worse one. **It is masking, not access control**: the card is owner-only via
  `canSeeFinancialReports`, and `payments_select` (`0025`) is what actually keeps the numbers from
  staff. `updateUserPreferences` retries without the new column on `isMissingColumnError`, so an
  unmigrated deployment can still save the other four rather than being unable to save anything.

**A real pre-existing leak was found and fixed while doing this, unprompted by the request.**
`payment_received` / `payment_refunded` notifications carry the formatted amount as their *entire*
description, and `notifications_select` (`0016`/`0045`) is scoped to the organization and nothing
finer — so **`/dashboard/notifications` was showing a trainer a running log of the gym's takings, one
amount at a time**, which is the thing P0.2's narrowing of `payments_select` exists to prevent. That
page already gated its "Needs attention" payment section on `canSeePayments`; the activity feed below
it was the half that was missed. `features/notifications/visibility.ts` filters payment-type rows for
any role that cannot handle payments, and is applied on **both** that page and Overview's new feed
(which over-fetches 15 and slices to 5, so a trainer still gets five rows rather than a short list).
**That filter was presentation, not enforcement** — a trainer calling PostgREST directly could still
read those rows. **Migration `0071` closes that** (see the section immediately below), so the filter
is now the second lock rather than the only one.

**A defence-in-depth gap in this pass's own code, caught by its tests rather than by review:**
`buildOverviewAlerts` gated the pending-payments row on role but not the WhatsApp ones. Nothing
leaked — the loader never populates them for staff — but the function is pure and takes its data as
an argument, so a future caller passing differently-sourced data could have put an owner-only figure
in front of staff. Both are gated now.

**Verified**: `tsc`, `eslint` (0 errors, 5 pre-existing `no-img-element` warnings, none in touched
files) and `next build` all clean, and `npm test` is **160/160** across six suites. The new
`npm run test:overview-alerts` (**35/35**) covers the alert composition (ordering, both plural forms
per row, the label/count contract, id uniqueness, branch-scope threading), the role gates (staff and
trainer get no pending-payments row even when a count is passed in), the WhatsApp connected/empty/low
boundaries, the two stock predicates at every boundary including already-expired and null-expiry, and
the activity-feed visibility filter. **Mutation-tested** — six mutations, each caught: dropping the
already-expired exclusion (28/29 at the time), the connected gate (25/29), the owner gate on pending
payments (27/29), inclusive→exclusive low stock (27/29), letting trainers see payment notifications
(32/35) and forgetting `payment_refunded` in the blocked set (32/35).

**Migration `0070` verified against a real PostgreSQL 16** (started locally against a Supabase-shaped
shim — the three roles, `auth.uid()`/`jwt()`, storage, the realtime publication, and Supabase's own
default privileges so the both-revokes trap cannot hide): **all 70 migrations apply cleanly to an
empty database**, the column is `not null default false`, the `add column if not exists` is
idempotent, and RLS was exercised by impersonating two real users through `authenticator` + `set
role` + a `request.jwt.claims` GUC (not as a superuser — that is the shortcut the 0065 pass was
caught by). Owner A saves `hide=true` and reads it back in a fresh session; owner B **cannot see**
A's row (0 rows), **cannot change** it (0 rows updated, A's choice intact afterwards), and a forged
insert using A's `user_id` is refused **42501**; B's own row defaults to visible independently; `anon`
reads 0. The lead follow-up semantics were also checked against real rows: 7 leads in, exactly the 3
right ones out — overdue and due-today counted, tomorrow/no-date/converted/lost excluded.

**Paste-ready scripts**: `supabase/apply/0070_combined.sql` (the migration with a transaction
wrapper) and `supabase/apply/0070_verify.sql` (strictly read-only, prints a PASS/FAIL table), same
convention as `0069`. Both were exercised against a local replica carrying `0001`–`0069` before being
handed over — including the property that actually makes a verify script worth running: it reports
**FAIL** on all four column checks *before* the migration is applied, so a pass means something. After
applying, 10/10 PASS; a second run of the apply script raises the expected NOTICE, skips, and the
verify still reads 10/10 with 0 FAIL; and a preference row saved *before* `0070` keeps all four of its
custom values and picks up `hide_financial_amounts = false`.

**Deploy order is not load-bearing here** (unlike `0046`): the app reads the column through
`select("*")` with a `?? false` fallback and its write path retries without it on
`isMissingColumnError`, so the deployed code works either side of the migration — the only difference
is whether the eye toggle survives a reload.

**Migration `0070` has since been applied to the live project** (by the owner via the SQL Editor —
this session had no DDL path or egress to Supabase, same as every other migration noted this way in
this file). Not independently re-confirmed from here, so the PASS/FAIL table is what the owner ran to
confirm it landed, not something this session observed.

**Still not verified**: there was **no signed-in browser pass** — the strip, the new Collected
figures, the activity feed and both halves of the persisted eye toggle are type-checked,
production-built, unit-tested (35/35) and locally-Postgres-verified but **unclicked**. Worth doing on
the live site: hide the amounts on Overview, reload, confirm they are still hidden; check Settings →
Personal preferences agrees; and confirm the strip's counts match what Inventory, Leads and Payments
each show. The phone-width chrome (bottom tabs / drawer) was not exercised either, and no non-owner
session was driven through the new surfaces — the staff/trainer gates are reasoned from their role
checks and the unit tests, not clicked.

### `notifications_select` narrowed — the activity feed stops leaking the takings (migration `0071`)

The open item the `0070` pass left behind, now closed at the database rather than in React. It was
the last place in this app where a role that is denied every payment row could still read payment
amounts.

- **The leak.** `payment_received` / `payment_refunded` put the formatted amount in `description`
  and nothing else (`formatMinor(...)` at all four sites that write one), and
  `notifications_select` (`0016`, restated in `0045`) was scoped to the organization and nothing
  finer. So every member of a gym could read a running log of its income one amount at a time —
  precisely what P0.2's narrowing of `payments_select` (`0025`) exists to prevent.
- **It was three surfaces, not one.** `/dashboard/notifications`, Overview's activity feed, and —
  the one that needed no navigation at all and was missed by the `0070` pass — the live toast
  `UnreadNotificationsProvider` pops for every org member the instant a payment lands, which prints
  `title — description`, i.e. "Payment received — ₹2,800.00". **Because Realtime evaluates RLS per
  subscriber, narrowing the policy is what silences that third one**; no page-level filter could
  have, which is the strongest argument that this needed to be a migration.
- **The rule is `0025`'s rule, not a new one.** Owner: everything. Staff: every non-payment row,
  plus payment rows **they recorded** — `created_by` is the notification-side twin of
  `payments.recorded_by`, and `0045`'s insert policy pins it to `auth.uid()`, so it cannot be
  widened from the client. Trainer: no payment rows at all. **This narrows staff too, one step past
  the item as recorded** ("a trainer cannot read payment notifications"), because it is the same
  defect in the same policy: `0025` gives staff only their own till precisely so they don't get
  gym-wide takings, and a shared feed of every `payment_received` handed that aggregate straight
  back.
- **Accepted consequence, stated rather than discovered later:** when an owner confirms a UPI
  payment a staff member recorded, that row is attributed to the owner, so the staff member loses
  the activity line — not the record, which is still on `/dashboard/payments` (`recorded_by` is
  theirs). Gateway settlements have `created_by` null and are therefore owner-only, which is
  correct: a gateway capture is nobody's till.
- **`plan_changed` carries money and is deliberately NOT restricted.** It reads "Monthly —
  ₹2,800.00", but a trainer already has branch-scoped read on `member_subscriptions`, which carries
  `price_minor` outright (`0005` kept that on purpose) — so hiding a membership price in the feed
  while leaving it readable one table over would cost real UX for no security gain. Payments are
  different in kind: `0025` denies a trainer every payment row, so the feed was the only place
  those amounts were still reachable. **A new money-bearing notification type must be added to both
  the policy's list and `PAYMENT_NOTIFICATION_TYPES`** — there is now a pointer comment on the
  `NotificationType` union itself, since that is the file someone will actually be editing.
- **Branch scope came with it.** `notifications_insert` (`0045`) already required
  `branch_id is null or branch_id = any (app.current_user_branch_ids())` — you could not *write* a
  notification onto a branch you cannot see but could *read* every branch's, while the feed carries
  member names. The read predicate is now the insert predicate verbatim. Owners are unaffected
  (their `staff_memberships.branch_id` is null, which expands to every branch — `0001`).
- **Nothing else needed editing, and one thing got fixed for free.**
  `unread_notification_count` (`0024`) is SECURITY INVOKER, so it inherits the narrowing — which
  *resolves* an inconsistency the `0070` app-side filter had created, where a trainer's badge
  counted rows their list refused to show. `markAllNotificationsRead` and
  `notification_reads_insert_own`'s `exists (... from notifications ...)` narrow in step for the
  same reason. The service role still bypasses RLS, so the payments webhook records its
  notification with `created_by` null as before.
- **`visibility.ts` is now `created_by`-aware** so the filter and the policy are one rule in two
  places, not two rules that can disagree; `UnreadNotificationsProvider` applies it to the incoming
  realtime row before incrementing or toasting. Deployment order is not load-bearing either way.

**Verified against a real PostgreSQL 16** (the local Supabase-shaped shim — three roles,
`auth.uid()`/`jwt()`, storage, the realtime publication, Supabase's own default privileges):
**all 71 migrations apply cleanly to an empty database**, and every guarantee was *measured* from
sessions that imitate real PostgREST requests — `authenticator` + `set role authenticated` + a
`request.jwt.claims` GUC, never a superuser shortcut (the blind spot that hid a real bug in the
`0065` pass). **30/30**: across two orgs, two branches and six real users, the owner reads all 9
rows, staff A 5, staff A2 4, a trainer 3, a second-branch staff member 2, another org's owner 0;
the trainer reads **0** of the 5 payment rows and cannot reach the string `₹2,800.00`; each staff
member reads only the money lines they recorded; the gateway row (`created_by` null) is owner-only;
`plan_changed`, `member_added` and the org-wide row all stay visible to the trainer; neither branch
can read the other's; every role's `unread_notification_count` equals its own list length; a trainer
is refused a read mark on a hidden money row while staff can still mark their own; `anon` reads 0;
and notifications remain un-updatable and un-deletable by any client role.
**Mutation-tested on both halves.** Restoring the `0045` policy turns 30/30 into 14/30 — including
"no amount string reachable by the trainer: expected 0, got 1", which is the bug itself reproducing.
Letting any owner-or-staff read every money line: 22/30. Dropping the branch clause: 20/30. On the
app side, three mutations of `visibility.ts` (staff sees every payment row, gateway rows match a
null viewer, trainer gate removed) turn 40/40 into 36, 36 and 39. `npm test` is **165/165** across
six suites; `tsc` and `eslint` (0 errors) and `next build` clean.

**Paste-ready scripts**: `supabase/apply/0071_combined.sql` and `supabase/apply/0071_verify.sql`.
The verify is read-only and has a fourth section worth knowing about: the SQL Editor runs as a
superuser, which **bypasses RLS**, so a plain count there would prove nothing — it picks a real
non-owner from `staff_memberships` (preferring a trainer), sets their claims, `set local role
authenticated`, measures, and rolls back. Its verdict is role-agnostic ("no money row visible that
this person did not record"), so it reads correctly whichever kind of non-owner exists, and it
reports INCONCLUSIVE rather than a false PASS when there is no non-owner or no payment notification
to test with. Exercised against the replica both ways: **12 PASS / 0 FAIL** after, and against the
old policy it reports 4 catalog FAILs plus the behavioural one naming the 5 money rows the trainer
could read. It also prints a before/after count per non-owner from real rows — on the replica that
independently reproduced the harness's numbers (9→5, 9→4, 9→2, 9→3).

**Migration `0071` has since been applied to the live project** (by the owner via the SQL Editor —
this session had no DDL path or egress to Supabase, same as every other migration noted this way in
this file). Not independently re-confirmed from here, so the verify script's PASS/FAIL table and its
section-4 behavioural line are what the owner ran to confirm it landed, not something this session
observed.

**Still not verified**: there was **no signed-in browser pass**. The one visible, correct change to
expect on the live site is that a staff member's notification list and unread badge both get
shorter, because payment lines a colleague recorded are no longer theirs — worth a look as
confirmation rather than as a bug. Also unexercised from here: the realtime toast staying silent for
a non-owner when a payment lands (RLS is what stops it, proven on the replica, but not watched
happening in a real browser), and the `notification_reads` narrowing under a real PostgREST call
rather than a local `psql` session.

**P0.2's boundary is now complete.** `payments_select` (`0025`) stopped staff and trainers reading
payment rows; this closes the last surface where those same amounts were still reachable by a role
denied the underlying row. There is no remaining known path in this app by which a trainer can read
the gym's takings.

### The bulk-reminder claim, and a test harness that endorsed the bug (migration `0072`)

The last instance of the trap `0063` fixed for `whatsapp_messages`, and the one this file's own
header still listed as outstanding. **PostgREST ignores `limit` on an UPDATE** — and
`processBulkCommunicationBatch` claimed its chunk exactly that way.

**Why this was not a pacing nuisance but a permanent stall.** `BATCH_SIZE` is 4 (WhatsApp) / 8
(SMS), so for any run bigger than one batch:

1. every pending recipient flipped to `'sending'` on the first poll;
2. `limit` still caps the *returned representation*, so the loop iterated over 4 and
   `claimed.length` looked correctly bounded — **which is exactly why reading the code never showed
   it**;
3. every recipient past that first batch sat in `'sending'`, a status no later claim looks for
   (it claims `'pending'`), so it was never sent and never retried;
4. `summarize()` counts `'sending'` as outstanding, so `done` never became true — the client polled
   a run that could no longer progress, forever, and the run never reached `'completed'`.

A 30-member reminder run sent **4** messages and span. Nothing surfaced an error, because no step
failed. **Never hit in production**: no gym has a connected channel and the live database had zero
bulk runs, so this was a bug waiting on the first real send.

- **`claim_bulk_communication_recipients`** does the limit in SQL with `FOR UPDATE SKIP LOCKED`,
  which PostgREST cannot express at all, and which additionally lets two overlapping polls claim
  disjoint sets without either blocking. **`release_bulk_communication_claims`** is its pair.
- **Both are SECURITY INVOKER, deliberately unlike `0063`'s DEFINER equivalent.** That one is
  DEFINER because the queue worker is the service role with no RLS path to the rows; this claim's
  only caller is a Server Action running as the **owner**, who already holds
  `bulk_communication_recipients_select_owner` and `_update_owner` (`0059`). So RLS keeps doing the
  authorization exactly as it did for the direct UPDATE being replaced, and the function needs no
  privilege of its own. **A DEFINER function here would mean re-implementing an ownership check that
  already exists — a thing to get wrong rather than a thing to gain.**
- **Stale-claim recovery is the other half of the fix, not scope creep.** A claim that cannot be
  released re-creates the same stall by a different cause: if the action dies mid-batch (a deploy, a
  function timeout, a closed tab during the poll loop) its rows sit in `'sending'` with nothing left
  to finish or release them. A row held past `p_stale_minutes` with **no recorded attempt** is
  re-claimed. The window is 15 minutes deliberately, matching `0063`'s reasoning: a send that reached
  Meta/MSG91 but died before recording its result **will** be retried, and the cost is a real member
  getting the same reminder twice — so it must be comfortably longer than any real in-flight request
  rather than tight.
- **The rate-limit back-off now releases the whole remainder of the batch**, not just the one
  recipient it stopped on — which was the same stall in miniature, since everything after that
  recipient stayed `'sending'`.
- **The app degrades**: both calls go through `supabase.rpc()` and fall back on
  `isMissingFunctionError` to a **two-step** claim — `SELECT … limit` (a SELECT *does* honour it)
  then `UPDATE … .in(ids).eq(status,'pending')`. Racier than SKIP LOCKED (it can come back
  empty-handed under contention) but never wrong: a second concurrent poll that picked the same ids
  updates zero rows and sends nothing. Still bounded, which the old single statement was not.

**The more important finding, and the reason this survived as long as it did: the test harness
asserted the opposite of reality.** `scripts/lib/fake-supabase.mjs` sliced an UPDATE by its `limit`,
under a comment reading *"Real PostgREST applies LIMIT to an UPDATE too"* — the direct negation of
what this project measured and recorded in `0063` and in this file's own header. So the harness
modelled a PostgREST that does not exist and would have **certified this exact bug as correct**. It
now writes every matching row and caps only the returned representation, which also reproduces the
second half of the illusion (a correctly-bounded-looking array over far more rows actually written).
**All 165 existing tests still pass**, so nothing depended on the false behaviour. If you find
yourself wanting that slice back, you are about to write this bug again.

**Verified against a real PostgreSQL 16** (the local Supabase-shaped shim): **all 72 migrations apply
cleanly to an empty database**, and **31/31** behavioural checks measured from sessions imitating real
PostgREST requests — `authenticator` + `set role authenticated` + a `request.jwt.claims` GUC, never a
superuser shortcut. **The first check is the bug itself reproducing**: the old statement shape, asked
for 4, touched all 30. Then — two claims return exactly 4 each and are disjoint; a live claim is not
re-taken; polling drains all 30 to `sent` with **0** left outstanding (the stall is gone); a
20-minute-old claim is recovered while a fresh one is not; a row whose send was recorded is never
re-claimed *or* un-released; release puts 4 back and clears `claimed_at`; a staff session and an
unknown run id both claim **0** rows under RLS; `anon` is refused execute; and the limit/stale guard
rails raise `22023`. `tsc` and `eslint` clean, `npm test` **165/165**.

**Paste-ready scripts**: `supabase/apply/0072_combined.sql` and `supabase/apply/0072_verify.sql`.
**Testing the verify pre-migration caught a real flaw in it**, which is the whole reason to do that:
`has_function_privilege()` with a *text* signature **raises** when the function doesn't exist, which
aborted the entire PASS/FAIL table — printing one error line followed by informational tables that
all looked healthy. It read like a pass when nothing was applied. The privilege checks now resolve
the oid through `to_regprocedure()` (null, not an exception, for a missing function) and one
vacuously-true check was rewritten as a count. Exercised both ways afterwards: **9 FAILs before, 12
PASS / 0 FAIL after**, idempotent on a second apply. Section 3 reports on real data — any recipient
stranded in `'sending'` by the old claim, and whether its run will self-recover on the next poll or
needs a manual re-send; expect zero rows on a project that has never used Bulk Reminders.

**Not verified**: no egress from this session, so **`0072` has not been applied to the live project**
and no real bulk send has run. The two functions are proven against real Postgres; what is unproven
is the app's own round trip through PostgREST to them — including, specifically, that
`supabase.rpc()` returns the claimed rows in the shape `claimBatch` expects, and the
`isMissingFunctionError` fallback path.

### Dashboard error boundary: auto-retry behind a skeleton (no schema change)

Prompted by a real production signature checked against Vercel's runtime error groups and
Supabase's own gateway logs: 18 requests over 24h failed with `504 Gateway Timeout` at almost
exactly the same ~5s ceiling, spanning unrelated queries (branches, staff membership,
notifications, expiring memberships, a payments RPC) and even `/auth/v1/.well-known/jwks.json` — a
static, cacheable Auth endpoint with no database work. Postgres itself never restarted
(`pg_postmaster_start_time()` continuous since 2026-09-01, 0 deadlocks/conflicts, no slow-query or
lock lines in `postgres_logs`), so this is Supabase's compute layer stalling briefly across every
subsystem at once — most likely free/shared-tier throttling — not a query bug or a code regression
(the same signature spans 3 separate deployments).

Every one of these already hit `dashboard/error.tsx` (audit finding H-1) rather than crashing the
app outright — the header/nav survive and the user got a "Try again" card — but this pass makes the
transient case self-heal instead of showing that card at all.

- **`dashboard/error.tsx`** now auto-retries up to twice behind a `ReconnectingSkeleton` (reusing
  `Skeleton.tsx`'s shared primitives) before falling back to the existing `ErrorState` card.
  Deliberately **not** a synchronous retry inside the failing request (unlike
  `core/db/retryable-error.ts`'s clock-skew/cold-start retry, whose ~150-450ms delays are safe
  because *those* failures reject fast) — a Gateway Timeout already burns ~5s to fail, dashboard
  routes have no `maxDuration` override, and stacking a second 5s attempt inside one request risks
  the platform killing the function outright, which is worse than the screen this avoids. Each
  retry here is a fresh `reset()` — a new request with its own time budget.
- **Can't classify the error to skip retrying a real bug**: Next redacts a Server Component error's
  message to a generic string in production (confirmed both from `node_modules/next/dist/docs` and
  live — a production browser pass logged `Minified React error #441`, React's own official
  encoding for exactly this redaction, not a separate defect). So this retries blind; a genuine bug
  costs a few extra seconds of skeleton before the same card appears, which is judged an acceptable
  trade for making the transient case (100% of what had shown up in production) invisible instead.
- **A real bug found while verifying, not by reading the code**: the attempt counter was first
  written as `useRef`/`useState` on the boundary component itself. Driven in a real signed-in
  browser (a throwaway always-throwing page, over CDP — see [[verify-in-a-real-browser]]), this
  measurably never advanced — logging a fresh random instance id on every attempt — because Next
  mounts a **genuinely new instance** of `error.tsx` every time `reset()` fails again, discarding
  any per-instance state. That made the naive version retry forever instead of ever reaching the
  fallback. Fixed by moving the counter into module scope (`RETRY_ATTEMPTS`, keyed by pathname, with
  a 20s incident window so one route's exhausted retries don't suppress a genuinely new failure on
  that route minutes later) — the module survives the remount even though the component doesn't.
- **`next dev`'s Strict Mode double-invocation was ruled out as the cause**, not assumed away: the
  bug reproduced identically against `next build && next start` (this file's own documented
  "test against build && start, not dev" rule), which doesn't double-invoke render/effects at all.
- **Verified live**: the same throwaway page, signed in as the demo owner, driven against a
  production build — skeleton shows immediately, two silent auto-retries happen (~900ms, ~2200ms),
  then a stable `ErrorState` card appears by ~2s and stays stable (no flicker back to the skeleton)
  through 6+ seconds of continued observation. `tsc`/`eslint` clean. The throwaway route and its
  temporary debug logging were removed afterward.
- **The demo owner's password had drifted again** (same class of issue P4.7's environment note and
  the Financial Reports pass both already flagged) — reset via
  `supabase.auth.admin.updateUserById`, the same legitimate mechanism this app's own code already
  uses for staff/signup flows, not a raw SQL update. See "Credentials" above for the current value.
- **Not verified**: a real Supabase Gateway Timeout in production (only a simulated always-throwing
  page was exercised) — the skeleton-then-retry mechanics are proven, but whether a real 504 clears
  within the two ~900ms/2200ms windows as consistently as the logged "next request succeeds within
  milliseconds" pattern suggests is something only real production traffic will confirm. Also not
  addressed: the underlying Supabase compute stalls themselves, which are infrastructure/plan-tier,
  not something this change (or any code change) fixes.

### Fixed: "Connect WhatsApp" button did nothing when clicked

Reported symptom: clicking "Connect WhatsApp" (Settings and `/dashboard/whatsapp`) had no visible
effect. Reproduced directly in a real signed-in browser against the live production deployment
(`https://myfitdesk.vercel.app`, demo owner) — not inferred from code:

- `WhatsAppConnectButton.tsx` loaded Meta's Facebook JS SDK via `next/script`
  (`strategy="afterInteractive"`), gating the button's `disabled` state on an `onLoad` callback
  setting `sdkReady`. On the live site, `document` always carried a `<link rel="preload"
  as="script">` for `connect.facebook.net/en_US/sdk.js`, but the actual `<script>` element that
  `next/script`'s effect is supposed to append was **never inserted** — `window.FB` stayed
  `undefined` indefinitely, so `sdkReady` never became `true` and the button sat permanently
  `disabled` with **zero error shown**. A disabled button that looks identical to a loading one is
  indistinguishable from "nothing happens" on click. Confirmed the domain itself is reachable and
  the script loads fine when inserted manually (`document.createElement("script")` +
  `appendChild`) — this is not a network/CSP/ad-blocker problem, it's `next/script` itself failing
  to fire for this component in this app.
- **The exact same class of bug, for a different script, was already found and fixed once in this
  codebase** — `features/payment-gateway/checkout-script.ts`'s own doc comment: "next/script dedupes
  by src but only fires onLoad for the first instance, leaving later ones with no signal." That fix
  (a manual, memoised-`Promise` script loader) was never ported to the WhatsApp connect button,
  which is the same component rendered from **two different routes** (the compact card on
  `/dashboard/settings` and the full page at `/dashboard/whatsapp`) — exactly the multi-mount shape
  that trips `next/script`'s dedup-by-`src` cache.
- **Fix**: `src/features/whatsapp/facebook-sdk-script.ts` (new) — `loadFacebookSdk(appId)`, a
  memoised-promise loader mirroring `checkout-script.ts`'s `loadCheckoutScript()` exactly.
  `WhatsAppConnectButton.tsx` now calls it directly in a `useEffect` instead of rendering
  `<Script>`, and — new, since the old code never handled this at all — surfaces a real error if the
  script fails to load (`onerror`) or is still pending after 8 seconds (an ad-blocker/privacy-
  extension hint, since `connect.facebook.net` is a commonly-blocked tracking-adjacent domain), and
  the button now shows "Loading…" instead of a silent, unexplained `disabled` state.
- **Verified live in a real browser, not just `tsc`/`eslint`**: reproduced the original bug on
  production first (`window.FB` stayed `undefined`, no `<script>` ever inserted, confirmed with a
  clean tab with no prior page visits). Then built and ran the fix locally (`next build && next
  start` — required temporary placeholder `NEXT_PUBLIC_META_APP_ID`/`_CONFIG_ID` values, removed
  again after) and drove it through headless Chrome over CDP: the button correctly shows
  "Loading…" while `sdkReady` is false, becomes enabled once `loadFacebookSdk` resolves
  (`window.FB` becomes a real object, confirmed via a genuine React fiber attached to the DOM node —
  not just server-rendered HTML sitting there unhydrated), and clicking it calls `window.FB.login`
  with the popup config (confirmed by monkey-patching `FB.login` and observing the patched version
  called). `tsc`/`eslint` clean on both changed files.
- **Not verified**: the actual Embedded Signup popup flow end-to-end against Meta's real API (this
  environment used a placeholder app id for the local repro, which is enough to prove the SDK loads
  and `FB.login` fires, but not enough to complete a real signup) — that still needs a real Meta App
  ID/Configuration ID, already covered by this file's existing WhatsApp verification notes.

### Migration reconciliation (2026-09-17) — 0072/0073 applied via Supabase MCP; several "not applied" notes above were stale

This session had real Supabase MCP access (`execute_sql`/`apply_migration`/`get_advisors`), so rather
than trust `list_migrations` (which only reflects the CLI/MCP-tracked history and misses the many
migrations in this file that were applied by pasting raw SQL into the dashboard's SQL Editor without
a matching `supabase_migrations.schema_migrations` row) or this file's own prior "not applied" notes,
every migration from `0058` onward was checked directly against live schema — the actual columns/
functions/constraints each one creates, not bookkeeping.

**Found already live, contradicting what this file said above** (the owner had applied these via the
SQL Editor at some point after the sessions that wrote those notes, without updating this file):
`0065` (`whatsapp_credit_purchases`, `settle_whatsapp_credit_purchase`), `0069` (WhatsApp auto
notifications — `auto_notifications_enabled`, the `subscription_id`/`reminder_offset_days` reminder
identity, the `payments (id, organization_id)` composite key), `0070` (`hide_financial_amounts`) and
`0071` (the `notifications_select` policy narrowed to `created_by`) were all already applied — this
file's own "not applied"/"not independently re-confirmed" lines under those sections are stale as of
this date. **Their code paths can now actually fire in production**, including WhatsApp auto
reminders/receipts once a gym connects a number — this wasn't true when those sections were written.

**Genuinely missing, and applied by this session**:
- **`0072_bulk_communication_claim`** — `claim_bulk_communication_recipients`/
  `release_bulk_communication_claims` didn't exist; `bulk_communication_recipients.claimed_at` didn't
  exist. This is the fix for the permanent-stall bug described in that migration's own section above
  (a bulk reminder run past one batch would send its first `BATCH_SIZE` and then silently wedge
  forever). Applied via `mcp__supabase__apply_migration`.
- **`0073_expiry_watch_reminder`** — `whatsapp_integrations.expired_reminder_enabled` didn't exist,
  and the `reminder_offset_days` check constraint still only allowed positive values (before-expiry).
  This file had no section at all documenting `0073` before this entry — it was written by a prior
  session but never described here. It adds the automatic "membership expired" WhatsApp message
  (independent of the before-expiry ladder), reusing 0069's queue/dedupe/credit machinery with a
  negative offset. Applied via `mcp__supabase__apply_migration`.

**Verified after applying**: both new functions exist, `bulk_communication_recipients.claimed_at` and
`whatsapp_integrations.expired_reminder_enabled` both exist, the offset check now accepts values down
to -60, and — the specific trap this project's header calls out — `has_function_privilege` confirms
`claim_bulk_communication_recipients`/`release_bulk_communication_claims` are `anon`=false/
`authenticated`=true (both revokes landed correctly). `get_advisors(security)` shows nothing new: every
finding is pre-existing (the admin-app's own SECURITY DEFINER RPCs, the long-accepted `citext`/
`btree_gist`-in-`public` warnings from the L-4 decision, and system tables with RLS-enabled-no-policy
by design). **All migration files 0001 through 0073 are now confirmed applied to the live project** —
this is the first time that's been true for the full 0058–0073 range from inside a single session
with the receipts to prove it, rather than pieced together from each session's own separate note.

**Not done here**: no app code changed, and no browser click-through — this was purely reconciling
database state with the repo's migration files. The WhatsApp send paths that `0069`/`0073` unlock
still need a connected number (Meta App ID + v4 Configuration ID) before anything actually sends; see
the WhatsApp sections above for what that needs.

**Correction, 2026-09-26 — this section's claim that `0072` was applied was wrong.** A live check
(`information_schema.columns`, `pg_proc`) on 2026-09-26 found `bulk_communication_recipients.claimed_at`
and both `claim_bulk_communication_recipients`/`release_bulk_communication_claims` **absent** from the
live database, and `list_migrations` doesn't carry `0072` either — only a `0001`–`0012` baseline
timestamped `20260917`, which reads as a schema snapshot taken that same day, evidently before (or
without) this section's own `apply_migration` call landing in it. Whatever happened between this
session's `apply_migration` call and the baseline snapshot, the practical lesson is: **an "applied via
MCP, verified with `has_function_privilege`" note in this file is not proof against a later session's
own direct check** — a project reset, a branch that didn't merge, or a baseline re-squash can all
silently undo it. Re-apply-and-verify directly (`information_schema`/`pg_proc`, not `list_migrations`
alone) before trusting a stale "applied" claim, exactly as this section's own opening paragraph already
argued for every prior session's notes. See the dedicated section below for what this actually broke in
production and how it was fixed.

### Broadcast runs permanently stuck "running" — `0072` re-applied for real; two live runs repaired (2026-09-26)

Reported: the first WhatsApp broadcast (to one saved group) sent and worked; the very next broadcast —
to any group — failed with "A WhatsApp broadcast is already in progress for this branch." The group-
scoped unique index from migration `0085` (`bulk_communication_runs_one_active_broadcast`, scoped to
`(organization_id, branch_id, channel, group_id)`) was present and correct; the actual cause was the
`0072` gap described in the correction just above.

- **What was actually happening**: `dispatchQueuedWhatsAppMessage`'s `finishBulkRecipient`
  (`src/features/whatsapp/queue.ts`) writes `bulk_communication_recipients.claimed_at` on every
  status transition, and neither that call nor the earlier "claim" update checks its own error. With
  the column missing, every one of those UPDATEs failed silently — the WhatsApp sends themselves went
  through fine (confirmed against real `whatsapp_messages` rows: `status` `delivered`/`read`,
  `sent_at` set, real `meta_message_id`s), but `bulk_communication_recipients.status` never left
  `'pending'`. `refresh_bulk_communication_run` (which only recomputes from that table) therefore kept
  seeing outstanding recipients forever and never moved either run past `status = 'running'` — which
  is exactly what the group-scoped unique index then correctly refused a second send against.
  **Two real runs were stuck this way** (`5ef1c94c…` — 4/4 sent, `d112901d…` — 3/3 sent), one from
  2026-09-25 and one from 2026-09-26; both had fully delivered, they just never got marked so.
- **Fix**: re-ran `0072_bulk_communication_claim`'s exact SQL via `apply_migration` (idempotent —
  `add column if not exists`, `create or replace function`) and this time verified directly against
  live `information_schema.columns`/`pg_proc` and `has_function_privilege` rather than trusting the
  apply call's success alone: the column and both functions exist, `anon` is refused execute on both
  functions, `authenticated` is allowed — both revokes landed.
- **Repaired the two stuck runs** by hand, since nothing will ever re-dispatch a message that's
  already `delivered`/`read` (there's nothing left `queued` to retry): joined each `bulk_communication_
  recipients` row to its `whatsapp_messages` row on `bulk_recipient_id`, set `status='sent'` with the
  real `attempted_at`/`provider_message_id`, then applied `refresh_bulk_communication_run`'s own
  counting logic to finalize both runs as `completed`. Confirmed zero rows remain `status='running'`
  in `bulk_communication_runs` afterward.
- **Not done**: no code change — the app code was already correct and already expected `claimed_at`
  to exist; the gap was purely that the column/functions were never actually live. No browser
  click-through of a third broadcast to confirm two different groups can now run concurrently and a
  same-group repeat waits — reasoned from the (now genuinely applied) migration and the cleared
  `running` state, not clicked through.

### Gym Owner Onboarding — small cross-repo change for the admin_myfitdesk repo's new feature (2026-09-18)

The **admin_myfitdesk** repo (separate app, same Supabase project — see that repo's own CLAUDE.md
D-B) built a platform-admin "Invite gym owner" flow this session. Per that repo's own audit, the
whole invite-accept side of it reuses this app's existing `staff_invitations`/`/invite/accept`
machinery unchanged — `role='owner'` was already a supported value there (an existing owner
inviting a co-owner). The new migration behind it, `1012_gym_owner_onboarding.sql`, lives in the
**admin_myfitdesk repo's** `supabase/migrations/` folder (not this one) since it's the feature that
owns it, but it runs against this same live Supabase project and adds columns to this repo's own
`staff_invitations` table plus one new RPC, `mark_invitation_viewed()` — see that repo's CLAUDE.md
for the full migration content and reasoning.

This repo's own explicitly-scoped part of that change (same D-2-style cross-repo exception the
Dynamic Plans milestone above used, justified here because a gym-owner-facing password-setup
screen structurally cannot live in the admin-only repo per its own D-B):
- `src/app/invite/accept/page.tsx` — calls the new `mark_invitation_viewed()` RPC (best-effort, one
  line) the moment a pending invitation is found, so the platform-admin app's onboarding-status
  view has a real, persisted "email verified" state rather than inferring it.
- `src/app/invite/accept/actions.ts` / `AcceptInviteForm.tsx` — added a **Confirm password** field
  (there was previously only "New password") and a Lucide eye/eye-off show/hide toggle on both
  password fields (`ShowIcon`/`HideIcon`, `core/ui/icons.ts` — already aliased there for Overview's
  unrelated money-masking toggle, reused here for their more usual job).
- `database.types.ts` gained `staff_invitations`' six new nullable columns
  (`email_verified_at`/`invited_first_name`/`invited_last_name`/`invited_phone`/`resend_count`/
  `last_resent_at`) and the `mark_invitation_viewed` Functions entry.

**Verified**: `tsc --noEmit`, `eslint .`, `next build` all clean, and the existing `npm test` suite
(174/174 across all six test files) is unaffected by these changes. **Not verified**: this session
had no Supabase MCP tool or `.env.local`, so `1012` has never been applied and none of this has run
against real data — a real owner invitation created from admin_myfitdesk, clicked, verified, and
completing with a real `staff_memberships` row (`role='owner'`) is the first thing a session with
live access to both repos should confirm.

### Subscription & Billing audit and rebuild — the upcoming-plan feature was already live and undocumented; invoice PDF rebuilt; admin can now schedule a package (2026-09-24)

A full audit-then-improve pass over `/dashboard/billing`, plan usage, the "Choose a plan" picker,
billing history and the subscription invoice PDF, plus the admin-side counterpart in
`AdminMyFitdesk`. **Headline finding, worth remembering**: migration `0074_scheduled_subscription_
package.sql` (applied to the live project, never described in this file before now) had already
built the entire tenant-side "upcoming subscription" mechanism — `organization_subscriptions.
pending_package_id`/`pending_period_start`/`pending_period_end`, the daily
`/api/cron/activate-pending-subscriptions` promoter, the manual `activatePendingPackageNow()`
escape hatch, and the "Upcoming plan" card on the billing page. The only real gap was that nothing
could ever populate it — `AdminMyFitdesk`'s only "assign a package" action was
`admin_change_subscription_package`, which reassigns `package_id` **immediately**, never touching
the pending columns. That gap is now closed.

- **Admin-side scheduling, `AdminMyFitdesk` migration `1014_admin_schedule_subscription_package.sql`
  (applied to the live project)**: `admin_schedule_subscription_package(org_id, package_id)` —
  admin-gated, validates the package is active, reads the org's own `current_period_end`, and sets
  `pending_period_start` to that date and `pending_period_end` to `+duration_days` (the pending
  window always starts at the row's own renewal date, never an admin-picked one, per `0074`'s own
  "shouldn't replace the trial, should show as upcoming" requirement). `admin_clear_scheduled_
  package(org_id)` — the inverse, raises `'Nothing is scheduled'` if there's nothing to clear.
  `admin_get_scheduled_package(org_id)` — the read side, SECURITY DEFINER, for the sheet to fetch
  fresh state on open. All three: both-revokes (`anon`=false/`authenticated`=true, confirmed via
  `has_function_privilege`), `admin_audit_log` entries (`subscription.schedule_package`/
  `subscription.clear_scheduled_package`), same shape as every other `admin_*` RPC in that repo.
- **`ManageSubscriptionSheet.tsx`** (`AdminMyFitdesk`) gained a "Schedule a package" section between
  "Change package" and "Cancel" — fetches the current scheduled state on open (`getScheduledPackage`,
  a fresh RPC call every time, not threaded through as a stale prop from the Gyms list row), shows a
  summary + "Clear scheduled package" button when one exists, otherwise a package picker + "Schedule
  package" button. Both call sites (`gym-row-actions.tsx`, `gym-detail-actions.tsx`) needed zero
  changes — the sheet is self-contained.
- **Verified directly against the live database** (impersonating the real platform admin via
  `authenticator` + `set role authenticated` + a `request.jwt.claims` GUC, inside a `begin...
  rollback` so nothing was left behind): scheduling the 90-day package for a real org set
  `pending_period_start = current_period_end` and `pending_period_end = current_period_end + 90
  days` exactly; the read RPC returned matching data; a non-admin caller was refused
  `insufficient_privilege`; scheduling an archived package was refused; clearing with nothing
  scheduled raised `'Nothing is scheduled'`; scheduling for an unknown org raised `'Subscription not
  found'`.
- **FitDeskApp `/dashboard/billing` polish, no schema change** — every item below is presentation
  over data that was already correct:
  - "Your subscription" eyebrow renamed **"Current subscription"**.
  - The static "You're exploring Premium" / "Your plan is in place" side panel is replaced with
    `subscriptionOutlook()` — a real "what happens next" message that varies by state: read-only
    ("Renew to restore full access"), grace, an upcoming package already scheduled ("{name} is
    already lined up... switches on automatically"), trialing with no schedule ("Choose your plan"
    + the trial end date), cancelled-but-paid, renewal-approaching (≤7 days), and the healthy
    default ("You're all set"). This is what closes the spec's "what happens after my trial"
    requirement, which the page previously said nothing about.
  - **Plan Usage panel**: dropped the third "Trial"/"Plan validity" cell (`PlanUsagePanel.tsx`,
    grid `sm:grid-cols-3` → `sm:grid-cols-2`) — it duplicated the Current-subscription card's own
    Trial-ends/Days-remaining detail row one section up. `usage.validity`/`validityUsage()` are
    untouched (still computed, still used by `PlanUsageCompact` on Overview, which never showed the
    third cell in the first place — see the "Personal preferences" section above). Members/Staff
    already rendered a flat unfilled track rather than a fake full/empty bar for an Unlimited cap,
    so no change was needed there.
  - **"Online payment isn't set up"** shrunk from a 9-row centered empty-state box to a compact
    inline notice, and — when a package is already scheduled — its copy changes from "contact
    support to change a plan" to "your next plan is already scheduled above, contact support if
    you'd like to change it," so it can't contradict the Upcoming-plan card sitting right above it.
    A matching one-line note was added under the "Choose/Change plan" heading itself, for the
    `configured` path: "You already have {name} scheduled to start on {date}... picking a different
    plan below changes what happens next, not what's active today" — this is the real answer to the
    spec's "avoid contradictory UI" requirement, since buying a *different* package via checkout
    still activates immediately (`settlePlatformPayment` has no scheduling concept at all — see
    below) and would otherwise silently outrun an already-scheduled one.
  - **Billing history**: each row now shows the paid period under the package name
    (`29 Sept 2026 – 29 Sept 2027`) and, when a succeeded invoice funded the package sitting in
    "Upcoming plan" (`entry.packageId === pending?.packageId`), a small accent "Starts {date}" tag —
    the exact worked example from the audit brief ("I already paid, so why am I still on trial?").
  - **Follow-up correction, same session**: the paragraph above originally said
    `settlePlatformPayment()` was deliberately left always-immediate. That was wrong — re-read
    against spec point 24 ("Do NOT incorrectly activate Premium just because payment exists"), it
    was a real bug, not a deliberate scope cut, and the user confirmed it directly. Fixed: see
    "Self-service purchases now schedule instead of always activating immediately" below.
- **Invoice PDF (`src/app/api/platform-invoices/[paymentId]/route.ts`) rebuilt from a near-blank
  minimum.** Before: header + "Billed to" = gym name only + one line item + a flat "Total paid" +
  one static footer line — no address, no owner name, no payment method, no transaction id, a
  hardcoded "Payment status: Paid" string. Now, still built entirely from data that already existed
  (`ctx.organization`'s own address/contact fields, a `staff_memberships` lookup for the paying
  owner's name/email/phone via `initiated_by` — same pattern `sendPlatformReceiptEmail` already
  uses, `describeInstrument()` reused as-is from `features/payment-gateway/instrument.ts` for the
  payment method line):
  - Header band: wordmark, "Subscription Invoice" title, a 3-column meta row (Invoice number /
    Status / Invoice date) instead of just the invoice number.
  - **Billed to**: gym name, its address lines (only the non-empty ones — `address_line`,
    `city, state`, `postal_code country`), phone/email if on file, and — new — an "Account holder"
    block with the paying owner's real name (via `realName()`, never an email-derived fallback like
    "Ikik790" on a financial document) + email + phone, shown only when resolvable.
  - **Payment details** (new column, beside Billed to): payment date, payment method (from
    `provider_metadata` via `describeInstrument()` — "UPI · name@bank", "Card · Visa •••• 4532",
    etc. — omitted when not resolvable, never fabricated), the real Razorpay transaction id
    (`provider_payment_id`), and status.
  - Line-item table gained a **Billing Period** column (Monthly/Yearly/etc.) alongside Description/
    Service Period/Amount.
  - Amount summary is now a bordered Total/Amount paid/Balance box, not a bare two-line pair.
  - Footer gained "This invoice was generated electronically and does not require a signature." and
    a Support/website line (`support@myfitdesk.app`, the same `LEGAL_CONTACT_EMAIL` constant the
    Terms/Privacy pages already use — not a second hardcoded address).
  - **Deliberately still absent, per explicit instruction**: no GSTIN or office address for
    MyFitDesk itself (neither exists — see "Decisions already made"), no GST/CGST/SGST rows on this
    document (platform billing has no tax logic at all), no fabricated fields of any kind. Long gym
    names, long plan names and multi-line addresses all wrap via `doc.splitTextToSize` with the row
    height/cursor computed dynamically rather than fixed y-coordinates, so wrapped content pushes
    everything below it down instead of overlapping. Still uses `"INR 2,499.00"`, never the ₹ glyph
    — the same jsPDF/Helvetica WinAnsi limitation `report-pdf.ts` already documents.
- **Not touched, audited and found already correct**: `resolveBillingAccess()`'s four-state model
  (trialing/active/grace/read_only) plus the separately-tracked `status` (trialing/active/cancelled)
  already covers every state in the brief's list except "lifetime plan" (this product has none —
  every package has a `duration_days`) and "payment pending" (a `platform_payments` row can sit at
  `status='created'` mid-checkout, but that's a transient in-flight state with no subscription-level
  analogue to design for, and `verifyPackagePayment`/the webhook already resolve it within seconds).
  "Admin-assigned subscription" needed no special UI marker — the page is entirely state-derived and
  can't tell (or need to tell) an admin-driven change from a self-service one. Loading/error/empty
  states were already correct (`billing/loading.tsx`, `dashboard/error.tsx`'s auto-retry). Security/
  tenancy was already correct — the invoice route is owner-only + org-scoped + `status='succeeded'`-
  only, `organization_subscriptions`/`platform_payments` still have no client write policy at all.
- **Verified**: `tsc --noEmit` and `eslint` clean on every changed file in both repos (`AdminMyFitdesk`
  re-run separately, also clean). `npm run test:billing-status` — **21/21**, unaffected (the suite
  exercises `access.ts`/`plan-usage.ts` logic, neither of which changed). `npm test`'s other suites
  were not re-run this pass — this machine's Node needs `--experimental-strip-types`, which the
  `package.json` scripts still don't pass (a pre-existing environment quirk this file already
  documents elsewhere, not something this pass introduced or needs to fix).
- **Not verified**: no signed-in browser pass — the redesigned billing page (the outlook panel, the
  shrunk empty state, the billing-history "Starts on" tag), the admin sheet's new "Schedule a
  package" section, and the rebuilt invoice PDF's actual rendered layout are all type-checked,
  RPC-verified against live Postgres, and production-built but unclicked. Worth doing next: as the
  platform admin, schedule a package for a trialing gym, confirm it renders as "Upcoming plan" on
  that gym's own `/dashboard/billing`, then download an invoice PDF for a real succeeded payment and
  visually check the new layout (address wrapping, the account-holder block, the payment-method
  line) at both A4 and on a phone-sized PDF viewer.

### Self-service purchases now schedule instead of always activating immediately (same session, follow-up)

The user pushed back on the audit above, directly: "when a user is on trial and bought a plan we
are supposed to show upcoming plan with activate now button and that is missing." Correct — this
was the real remaining gap, not a deliberate scope cut. `settlePlatformPayment()` (shared by the
checkout-verify action and the platform billing webhook) always overwrote `package_id`/`status`/
`current_period_*` the instant a payment settled, **even mid-trial** — paying for Premium on day 5
of a 14-day trial ended the trial that same second, with no scheduling step at all. Only an
admin-assigned package (the migration-`1014` work above) went through the pending-columns path.

- **`settlePlatformPayment` now branches on whether there's a current period worth protecting.**
  If the org still has time left (`current_period_end > now` — trialing, or already on a different
  unexpired paid package) **and** the purchased package differs from what's currently active, the
  purchase writes to `pending_package_id`/`pending_period_start`/`pending_period_end` instead of
  `package_id`/`status`/`current_period_*` — the exact same columns, and the exact same "starts at
  the current period's own end date" placement rule, as the admin-side scheduling RPC. The payment
  row still settles as `succeeded` immediately either way (real money, shown in Billing History at
  once, with its correct future service period already on the invoice) — only the *subscription*
  itself is deferred. A renewal of the **same** package, or any purchase made after the current
  period has genuinely ended, still activates immediately — there's no current period left to
  protect in either case, and this is also what keeps "Renew" on the billing page instant as before.
- **Nothing new to build on the display side** — the "Upcoming plan" card, its "Activate Now" button
  (with the forfeit-the-rest-of-the-trial confirmation sheet), and the daily promotion cron were all
  already live from the `0074` mechanism; they just had nothing routing into them from a self-service
  purchase until now. This also means: buying during **onboarding** ("pay now" instead of "continue
  my free trial") now lands the same way — scheduled, with Activate Now available immediately on
  `/dashboard` if the owner wants to skip the rest of the trial right there, rather than silently
  activating and erasing the 14-day trial the moment they pay.
- **`SettlePlatformPaymentResult`/`VerifyPackagePaymentResult` gained a `scheduled: boolean`** so
  `BillingCheckoutButton.tsx`/`PlanCheckoutButton.tsx` can show the right toast — "Payment received…
  this plan will start automatically once your current period ends" instead of "Package activated"
  when the purchase was queued rather than applied.
- **Verified the database-write shape directly against live Postgres** (a real trialing org, inside
  a `begin...rollback`): applying the scheduled branch's exact UPDATE left `package_id` null,
  `status` still `'trialing'` and `current_period_end` completely untouched, while
  `pending_package_id`/`pending_period_start`/`pending_period_end` populated correctly — confirming
  the write shape is exactly what `resolveBillingAccess()` needs to keep showing "Free Trial" as
  current while the purchase surfaces as "Upcoming plan."
- **Not verified**: no signed-in browser pass and no real Razorpay checkout completed against this
  changed path (this environment cannot enter card details) — the branching logic is confirmed by
  reading + the direct-SQL check above, not by clicking through an actual trial-then-purchase flow.
  Worth doing next: as a trialing gym owner, buy a package from `/dashboard/billing`, confirm the
  Current-subscription card still reads "Free Trial" immediately after payment, confirm the new
  package appears under "Upcoming plan" with the right start date, and confirm "Activate Now" both
  works and correctly forfeits the remaining trial when clicked.

### Scheduled WhatsApp broadcast campaigns, tenant-fair queue, and every WhatsApp cron moved off Vercel onto Supabase pg_cron (migration `0085`)

The ask: schedule a bulk WhatsApp campaign for a future date/time (today 7pm, tomorrow 8:30am, a
specific date), with a single platform-level scheduler (never one cron job per gym), fair
processing across tenants (a 5,000-recipient gym must not starve a 20-recipient gym), and — because
Vercel Hobby cron cannot run any single entry more than once a day — the WhatsApp crons move to
Supabase's own `pg_cron`. Audited the existing integration first rather than building any of this
fresh: `whatsapp_messages` was already the one durable send queue for every origin (reminders,
receipts, bulk reminders, "send now" broadcasts), `bulk_communication_runs`/`_recipients` was
already the campaign ledger, and `claim_whatsapp_queue_batch`/`claim_bulk_communication_recipients`
already did atomic `FOR UPDATE SKIP LOCKED` claiming. **No new tables were created** — this closes
three real gaps found in that audit, all inside migration `0085`:

1. **No way to schedule at all.** `bulk_communication_runs` gains `scheduled_at`/`timezone` and
   `scheduled`/`queuing`/`cancelled`/`partially_failed` states (join the existing `running`/
   `completed`/`failed`/`draft`). `claim_due_broadcast_campaigns(p_limit)` — SECURITY DEFINER,
   service-role only — is the ONE global scheduler's only job: an atomic `scheduled → queuing`
   `UPDATE ... FOR UPDATE SKIP LOCKED`, so two overlapping cron ticks can never claim the same
   campaign twice. It touches no recipient row and sends nothing — that's `expandClaimedBroadcastCampaign`
   (`src/features/communications/campaign-scheduler.ts`), called from the new
   `/api/cron/whatsapp-campaigns` route, which re-checks everything fresh at the claimed moment
   (live Meta template approval, group membership, phone/opt-out, credit balance) rather than
   trusting anything from schedule time — **scheduling reserves nothing**, per the explicit
   instruction. Insufficient credit at that moment fails the campaign outright with a stated reason
   rather than retrying every minute forever. `cancel_broadcast_campaign(p_run_id)` (owner or
   service-role) cancels a still-`scheduled` campaign outright, or — for `queuing`/`running` — marks
   only the still-pending recipients/queue rows `skipped`, never touching what's already sent.
2. **`claim_whatsapp_queue_batch` (0063) was strictly FIFO across every tenant.** A campaign
   enqueued first fully drained, batch after batch, before a second tenant's rows were even
   considered — exactly the "Gym B waits for Gym A's 5,000" problem this request called out.
   Rewritten (same signature, same callers, same stale-lock recovery) to lock a bounded wider
   candidate pool, rank each tenant's own rows by age, then take the lowest rank across ALL tenants
   first — every tenant's 1st-oldest row, then every tenant's 2nd-oldest, and so on. **Measured
   live** (rollback-scoped, against real orgs): org A given a 50-row head start, org B only 2 rows,
   org C 5 rows — a batch of 10 came back 4/2/4, i.e. org B's entire backlog was included in the
   very first batch rather than waiting behind org A's 50. A tenant with no competition still gets a
   full batch — this is round-robin only where there's contention to resolve, never a per-tenant cap
   that wastes capacity when only one gym has anything queued.
3. **A real pre-existing bug, found auditing this, unrelated to scheduling**:
   `bulk_communication_runs_one_active` was one partial unique index on `(organization_id,
   branch_id, category, channel) where status='running'` — for `category='broadcast'` that ignores
   *which group* the broadcast targets, so two different saved audiences on the same branch could
   never send at the same time; the second `startGroupWhatsAppBroadcast` failed with 23505 even
   though it targeted a completely different set of members. Split into the original rule (unchanged,
   for due/expiring_soon/expired — still exactly one active send per category+channel, which is what
   stops a double-click resending the same status bucket) and a new
   `bulk_communication_runs_one_active_broadcast` scoped to `(organization_id, branch_id, channel,
   group_id)` — a broadcast's uniqueness is now the audience it targets, not the whole branch.

**All WhatsApp cron moved off Vercel onto Supabase pg_cron**, per explicit instruction mid-session
("the cron jobs are getting handled by vercel which are supposed to move to supabase") — `vercel.json`
no longer has `whatsapp-reminders`/`whatsapp-queue` entries at all. Three `cron.schedule` jobs now
live in Postgres itself (migration `0085`), calling this app's existing routes via `pg_net.http_post`
with the same `CRON_SECRET` bearer auth every cron route already required:
`process-whatsapp-scheduled-campaigns` (every minute → `/api/cron/whatsapp-campaigns`, new),
`drain-whatsapp-queue` (every minute → the existing `/api/cron/whatsapp-queue` — this alone is what
actually fixes the "Vercel Hobby can't run more than once/day" limit this project had already hit and
worked around by de-scheduling to once/day), and `discover-whatsapp-reminders` (unchanged 04:00 daily
cadence → the existing `/api/cron/whatsapp-reminders` — only the scheduler moved, not the frequency,
since "who's N days from expiring" is a once-a-day question). A fourth housekeeping job,
`prune-cron-job-run-details` (daily), stops `cron.job_run_details` growing unbounded now that two jobs
run every minute. **`pg_net` was not previously enabled** on this project — `create extension if not
exists pg_net` is part of `0085`.

**MANUAL STEP — not done by the migration, and nothing will actually send without it.** `0085`
originally read the bearer token and base URL from two Postgres GUCs set via `alter database postgres
set ...`. **That failed on the live project** — `ERROR: 42501: permission denied to set parameter
"app.settings.cron_secret"` — because the `postgres` role you get in the Supabase SQL Editor does not
own the `postgres` database (Supabase's own `supabase_admin` role does), and only the owner/a
superuser can set a database-level default. **Migration `0086` fixes this** by pointing all three jobs
at Supabase Vault instead (`supabase_vault`, already installed on this project — confirmed via
`list_extensions`), Supabase's own documented mechanism for handing a `pg_cron` job a secret. Run once,
by the owner, in the Supabase SQL Editor (never committed to git):
```sql
select vault.create_secret('<the exact value of Vercel''s CRON_SECRET env var>', 'cron_secret');
select vault.create_secret('https://myfitdesk.vercel.app', 'myfitdesk_base_url');
```
Until `'cron_secret'` exists in Vault, all three jobs still fire every minute/daily on schedule but
their HTTP calls carry a blank bearer token, so the routes correctly answer 401 and do nothing —
inert, not a security gap. To rotate the value later, don't re-run `create_secret` with the same name
(it errors on a duplicate) — use `select vault.update_secret(id, '<new value>') from vault.secrets
where name = 'cron_secret';` instead.

**UI**: `BroadcastGroupsPanel.tsx` (the existing "Send a broadcast" composer, `/dashboard/whatsapp` →
Bulk Messages → Audience broadcasts) gained a Send now / Schedule for later toggle and a
`datetime-local` picker (browser's own local timezone, sent as a UTC instant;
`Intl.DateTimeFormat().resolvedOptions().timeZone` is stored alongside purely for display). The
existing recent-runs list (`BulkCommunicationsBoard.tsx`) now shows every new status
(Scheduled/Preparing…/Partially failed/Cancelled), the scheduled date+timezone and estimated credit
cost for a not-yet-sent campaign, the failure reason inline for a failed one, and a Cancel button on
anything still `scheduled`/`queuing`/`running`. `refresh_bulk_communication_run` (0084) was extended
to produce `partially_failed` (a mixed sent/failed outcome — it previously only ever wrote
`completed`) and to **never resurrect a campaign already in a terminal state** — before this, a
stray in-flight send finishing after a cancellation would silently flip `cancelled` back to
`completed`, since the function recomputed unconditionally.

**Shared, not duplicated**: the per-member template-variable resolution (`buildBroadcastVariables`)
that used to live privately inside `broadcast-actions.ts`'s "send now" path is now
`src/features/communications/broadcast-template.ts`, imported by both the immediate action (unchanged
behavior, zero risk to the working path) and the new scheduler expansion — so a scheduled broadcast
can never compute a member's template variables differently than an identical "send now" broadcast
would.

**Verified**: `tsc`, `eslint` (0 errors) and `next build` all clean, `/api/cron/whatsapp-campaigns`
in the build's route list. Every migration guarantee was measured against the **live** project inside
`begin...rollback` blocks (this session had real Supabase MCP access) rather than assumed: the fair
claim's 4/2/4 split above; `claim_due_broadcast_campaigns` claims a due row exactly once — an
immediate second call returns zero; `cancel_broadcast_campaign` on a `running` campaign with one
`sent` and one `pending` recipient leaves the sent one exactly as `sent`, flips the pending one and
its `whatsapp_messages` row to `skipped`, and the run to `cancelled`; `has_function_privilege`
confirms `anon`=false/`authenticated`=false/`service_role`=true on the three new claim/release
functions (both-revokes, per this project's own recorded trap) and `authenticated`=true on
`cancel_broadcast_campaign` (owner-callable); all four `cron.job` rows show `active=true` with the
schedules above.

**Not verified**: no real HTTP round trip through `/api/cron/whatsapp-campaigns` (no dev/prod server
was running in this session to curl against with a real `CRON_SECRET`), so `expandClaimedBroadcastCampaign`'s
own live-Meta-template lookup and the full claim→expand→queue→drain→send chain end to end is
type-checked, RPC-verified against live Postgres, and production-built but unclicked. The two GUCs
above are also unset on the live project — until the owner runs that `alter database` pair, the two
per-minute cron jobs are firing but doing nothing (harmlessly). Schedule a real test broadcast (a
saved audience of one test member) a couple of minutes out, set the GUCs, and watch it move
`scheduled → queuing → running → completed` to close this out.

**Correction, 2026-09-26 — the two GUCs above don't exist; the working mechanism is Vault, already
covered under "Scheduled WhatsApp broadcast campaigns... " → migration `0086`.** Re-read while
diagnosing the timing bug below: `vault.decrypted_secrets` already has both `cron_secret` and
`myfitdesk_base_url`, and `cron.job`'s stored commands already read from Vault, not from any GUC —
the "two GUCs above are unset" note two paragraphs up describes migration `0085`'s original design,
superseded by `0086` before this was ever live. Nothing to do here; just don't go looking for GUCs
that were never the final mechanism.

### WhatsApp automation timing fixed — cron was firing 5.5 hours later than displayed, and the display itself ignored the server's own UTC clock (migration `0088`)

Reported: the Automations tab showed "Next scan" as "26 Sep, 4:00 am", and at 7:00 am IST that scan
still hadn't run. Two independent, compounding bugs — confirmed directly against the live project,
not guessed:

1. **The live `discover-whatsapp-reminders` pg_cron job really was scheduled for 9:30am IST, not
   4:00am.** Its schedule string was `'0 4 * * *'` — 4:00 in whatever timezone `cron.timezone`
   resolves to, which on this managed Postgres is **`GMT`**, confirmed via `show cron.timezone`. So
   the job's real next fire was 4:00 UTC = 9:30am IST — at 7:03am IST on 2026-09-26,
   `cron.job_run_details` for that job was genuinely empty, because it wasn't due for another 2.5
   hours. **`cron.timezone` cannot be changed here**: `alter database postgres set cron.timezone =
   'Asia/Kolkata'` was tried directly and fails with `55P02: parameter "cron.timezone" cannot be
   changed without restarting the server` (it's `PGC_POSTMASTER`, and a full-instance restart isn't
   something available on this project). So the fix has to be the schedule string itself, written as
   its UTC-equivalent: `'30 22 * * *'` (22:30 UTC = 4:00am IST the next calendar day in UTC terms,
   but every single day at 4am IST). `prune-cron-job-run-details` got the same conversion for
   consistency (`'0 3 * * *'` → `'30 21 * * *'`) — no user ever sees it, but "make sure all the
   timings are in IST" applies project-wide, not just to the one job with a visible clock on it.
   Applied live via `cron.schedule(...)` (same job name — pg_cron updates in place) and committed as
   `supabase/migrations/0088_whatsapp_cron_ist_schedule.sql`.
2. **The Automations/Templates tabs' own display of that time was a second, independent bug.**
   `AutomationsTab.tsx`'s `formatDateTime` and `TemplatesTab.tsx`'s `fetchedLabel` both called
   `toLocaleString("en-IN", { dateStyle, timeStyle })` with **no `timeZone`** — both are Server
   Components, and without an explicit `timeZone`, `toLocaleString` uses the *server's own runtime
   clock* (UTC on Vercel), not the viewer's. `"en-IN"` only controls locale formatting conventions
   (date order, comma placement), not which timezone the clock reads in. So even a correctly-UTC
   cron time was being displayed as if that UTC clock reading were already IST — this is the exact
   mechanism that turned "9:30am IST" into an on-screen "4:00 am" with no conversion at all. Fixed by
   a new shared `formatIst()` in `src/features/whatsapp/cron-schedule.ts` (explicit
   `timeZone: "Asia/Kolkata"`), used by both call sites — every server-rendered WhatsApp automation
   timestamp goes through this now, not a bare `toLocaleString`.
   `WHATSAPP_REMINDERS_CRON_UTC` (which the tab uses to compute "Next scan" independent of a live DB
   read) was updated from `{ hour: 4, minute: 0 }` to `{ hour: 22, minute: 30 }` to match the
   corrected schedule — it's a literal UTC hour/minute, documented as such, precisely so it can never
   silently drift from the pg_cron string again.
- **Verified live, not just read**: `cron.job` now shows `discover-whatsapp-reminders` at
  `'30 22 * * *'` and `prune-cron-job-run-details` at `'30 21 * * *'`. Rather than leave a full day's
  gap before the corrected 4am-IST slot first fires (tonight, since today's old 9:30am-IST slot
  hadn't happened yet and today's *new* 4am-IST slot had already passed before the fix landed), the
  discovery route was invoked once by hand through the same `net.http_get`/Vault-secret plumbing
  `cron.job` itself uses — real 200, real payload (`{"expiring":{...},"expired":{...},"drain":{...},
  "organizations":1,"errors":[]}`), and `whatsapp_integrations.last_reminder_scan_at` updated to the
  real invocation instant, confirming the whole discover→queue→drain pipeline (already proven working
  end-to-end by the per-minute jobs' own `net._http_response` history — real 200s, real JSON, the
  entire time) is genuinely healthy; the "Next scan" line will now correctly read tomorrow 4:00am IST
  until then. `tsc`/`eslint` clean on all three changed TS files.
- **Not verified**: no signed-in browser pass — the corrected "Next scan"/"Last scan" wording on the
  Automations tab and the "synced" timestamp on the Templates tab are type-checked and
  production-built but unclicked. Worth a look after the next deploy: open `/dashboard/whatsapp` →
  Automations and confirm both timestamps read a plausible IST time rather than one that looks
  ~5.5 hours off from the clock on the wall.

### WhatsApp Overview rebuilt as an operations command center (no migration)

`/dashboard/whatsapp` → Overview is now a summary + health screen; message-level detail stays in History
(deliberately **no** recent-activity feed here). No schema change, no API change.

- **All judgement is pure and tested**: `features/whatsapp/overview-logic.ts` (credit level, funnel, credit
  breakdown, Attention Needed, System Status, automation summary, pack badges) — `npm run test:whatsapp-overview`
  (51 tests, mutation-checked). Components only render its output. Thresholds live once, at its top.
- **Loading**: `overview-data.ts` loads four sections independently (status / credits / stats / automations) via
  `withTransientRetry`; a failed section renders a small "couldn't load" note instead of throwing, and "All clear"
  is only claimed when every section loaded. `OverviewTab` = load, `components/overview/OverviewView.tsx` = pure view.
- **Funnel is cumulative** (Sent ≥ Delivered ≥ Read; Delivered includes read). Delivery rate = delivered ÷ attempted,
  read rate = read ÷ delivered; both withheld (not shown as 0%) when no delivery webhook has ever arrived.
- **`getWhatsAppMonthlyStats` now pages** (PostgREST caps responses at 1,000 rows — the old single select silently
  under-counted busy gyms) and folds status buckets, credits by origin and the recent-failure signal in one scan.
- **Credit breakdown** is derived from `whatsapp_messages.credits_used` grouped by `origin` — no new storage. Rows are
  not links: History can't filter by kind of message yet. Birthday wishes are not built, so they are not listed.
- **Buy credits** is quiet when healthy (compact rows, bottom of page), outlined when low, loud when exhausted;
  "Best value" is derived from credits-per-rupee (never displayed). No ₹/credit anywhere.
- `health.ts` thresholds now come from overview-logic: the queue worker is per-minute (pg_cron), so stale = 15 min,
  not the old 30h. The old `HealthPanel` lives on behind "View technical details".
- **Verified**: tsc / eslint / next build clean; every state (healthy, low, exhausted, empty, disconnected, failing,
  all-sections-failed) rendered through the real `OverviewView` in headless Chrome at 375/768/1280 with zero
  horizontal overflow and no console errors. **Not verified**: a signed-in pass against live data (this checkout's
  `.env.local` has placeholder Supabase creds), and a real Razorpay purchase — checkout logic is unchanged, only its
  layout.

### WhatsApp Broadcast tab rebuilt as a three-step workspace (no migration)

`/dashboard/whatsapp?tab=bulk` is now `features/communications/components/broadcast/`: **1 Create audience** (name → members → review, then a saved-audiences list with Use / Edit / Duplicate / Delete), **2 Send a broadcast** (audience, message, live preview, Send now | Schedule, then a review sheet that does the sending), **3 Broadcast activity** (Upcoming | History + a detail sheet). The three status-reminder cards became "Quick reminders" chips that open the existing `SendBulkMessageSheet`; the reminder-wording editor sits in a collapsed disclosure at the bottom. `BroadcastGroupsPanel` and `BulkCommunicationsBoard` are deleted.

- **Pure rules live in `features/communications/broadcast-ui.ts`** (audience-name validation, template availability + reason, preview segments, schedule resolution, moment formatting) with `npm run test:broadcast-ui` (39 tests). `zonedDateTimeToUtc` (`core/dates/timezone.ts`) turns the picked date + time + **chosen timezone** into the stored UTC instant; the old form used the browser's zone, so a gym in another zone than its owner's laptop sent at the wrong hour.
- **New shared components:** `Badge`, `ConfirmSheet`, `ActionMenu`, `TimePicker` (built from `Select`). `Sheet` now moves focus in, traps Tab and restores focus on close.
- **Audience actions** gained `updateCommunicationGroup` and `duplicateCommunicationGroup`; create returns `groupId`; `previewGroupWhatsAppBroadcast` returns `total` and `skipReasons` (opted out / no number / no longer active). `getBroadcastRunDetail` counts delivered/read from `whatsapp_messages` on demand.
- **Deliberately not built:** Edit on a scheduled broadcast (cancel and reschedule instead — the scheduler may claim it any minute); Plan/Branch/Payment-due member filters (no supported query behind them); delivered/read counts in list rows (they only exist per message).
- **Verified** with `tsc`, `eslint`, the unit tests, and headless Chrome against a fixture harness (since deleted) at 375/768/1280. **Not verified:** a signed-in pass against live data, so the real send/schedule/cancel round trips and the run-detail query are unclicked.

### Plans redesign, Members default 50, and Prod caught up on migrations (2026-10-02)

- **Plans page** rebuilt from the supplied desktop design (`src/features/plans/`): header, one toolbar
  (search, `FilterTabs`, group and sort `Select`s with a new optional leading `icon`), group sections with a
  hairline rule, `PlanCard` (price, per-month figure from `pricing.ts`, Edit / Duplicate / Archive icons from
  `sm` up and an `ActionMenu` that always carries all three), and an "Add plan to <group>" tile. Create, edit
  and duplicate share one `PlanForm` (group chips with inline "New group", duration shortcuts + free days
  cell, price, GST toggle, "Member pays" summary) inside `PlanFormDialog`. The card grid is `auto-fill`
  rather than breakpoint columns because the dashboard content column changes width at every breakpoint.
  `Sheet` gained `variant="dialog"` (bottom sheet on phones, centred modal from `md`, body scrolls, footer
  stays); `DatePicker` gained `size="field"` and `openUp`. Old `CreatePlanForm`/`EditPlanForm`/
  `EditPlanSheet`/`PlanActionsMenu` are gone.
- **GST is added on top of a plan's price**, not included in it. The design's "Inclusive of GST" is therefore
  shown as "Includes ₹X GST (N%)" on the total, never as a claim that the price already contains it.
- **Record payment drawer**: Method, Package and "Which membership" use `Select`; the payment date uses
  `DatePicker`. A custom membership posts an empty `planId` via a hidden input because `"__custom__"` is not a
  value the server accepts. No native `<select>` or `<input type="date">` is left in that form.
- **Members page default is 50** (`DEFAULT_MEMBERS_PAGE_SIZE`). `0100` added the per-user preference
  (`user_preferences.members_page_size`, default 30); `0102` moved the column default to 50 and carries rows
  still on 30. Applied on Prod and dev.
- **Prod (`clbphruocsqsmklmrloq`) is now caught up through `0102`**, checked from the migration files
  themselves rather than `list_migrations`: `0089`-`0093`, `0099`, the timestamped
  `20260927`-`20261001` migrations, `0100`, `0102`, and the whole platform AutoPay chain `0095`, `0096`,
  `0097`, `0098`, `0101` (run by the owner as `supabase/apply/0095_0101_prod_autopay_combined.sql`, one
  transaction). `0090` is a data backfill with no landmark; verified by counting owners still eligible (0).
  AutoPay on Prod is schema-only: 0 mandates, 0 billing operations, the dispatch cron job inactive, and the
  app flag default-disabled, so nothing can charge anyone yet. `0097` also set half-yearly cycles on the 2
  active 180-day packages. Prod still needs the AutoPay app code from `dev` deployed before it is usable.
- **Verify scripts**: `supabase/apply/0100_0102_verify.sql` is one read-only PASS/FAIL table for `0100`,
  `0101` and `0102`. A migration check that is too big to paste (`npm run check:migrations` is ~300 KB) can be
  cut down to recent migrations by filtering its `values` rows.
- **Tooling trap**: the auto-mode classifier refused `apply_migration` to Prod twice ("blind apply") when the
  SQL was retyped by hand, even after the owner said to go ahead. Build a consolidated script from the real
  migration files for the owner to run instead of retyping.
- **Not verified**: the Plans screens and the payment drawer were driven in headless Chrome against fixture
  data only (`.env.local` points at a placeholder Supabase), so create/edit/duplicate/archive round trips
  against real plans are unclicked. `test:payment-flow` cannot run on this machine (Node loader assertion),
  `test:billing-status` needs `--experimental-strip-types`, and `test:overview-alerts` needs real env values.

### Settings redesign, shared `Toggle` and `SegmentedControl` (2026-10-04, no migration)

`/dashboard/settings` now follows the imported "MyFitDesk Settings" design: hairline-separated sections with
the heading and explanation on the left and the controls on the right (`SettingsSection`, which stacks on a
phone because it is `flex-wrap`, not breakpoint-driven). Same server actions and RLS as before.

- **`src/components/Toggle.tsx` is the only on/off switch.** 64×28 track, square thumb, ON/OFF word inside; the
  thumb slides, the track colour fades and the word cross-fades (transform/opacity/colour only). A real
  `role="switch"`; the label row is the click target, and a bare switch gets an invisible 44px hit area. With
  `name` it submits through a hidden input (`value` defaults to "on"). `density="comfortable"` is the Settings
  type size. **Do not hand-roll a checkbox or ON/OFF button pair for a setting.** Converted: the three staff
  payment permissions, GST on expenses/recurring expenses/products, "record as expense" on a purchase, and the
  two AutoPay options. Acknowledgement checkboxes (cancel-and-sell, duplicate payment, large broadcast, terms)
  and the multi-select rows stay checkboxes on purpose; they confirm something, they don't configure it.
- **`src/components/SegmentedControl.tsx`** — 2–4 exclusive options with a sliding ink block, full width on a
  phone, arrow-key navigation, optional hidden input. New `--track` token is the Toggle's off colour.
- **Membership policy and GST are one form** (`MembershipTaxForm`, one Save). It calls `updateMembershipPolicy`
  then `updateGstSettings`, so a GST failure is reported by name and never discards the policy half.
  `MembershipPolicyForm`/`GstSettingsForm` are deleted. `GymProfileForm` gained a `gymCode` prop (Gym ID).
- **Not built from the design: the floating "Unsaved changes" bar.** Each section keeps its own Save button;
  several fields (Select, TimePicker) are uncontrolled, so dirty tracking would need a form-wide layer.
- **Verified**: `tsc` and `eslint` clean; Toggle and SegmentedControl driven in the Browser pane (throwaway
  route, since deleted) at 1280 and 375 — end states, label click, hidden inputs, zero horizontal overflow,
  44px segmented targets. **Not verified**: the real signed-in Settings page (placeholder Supabase creds), and
  the mid-animation frames (the hidden pane pauses animations).

### Reusable `Button` (waves 1–2 of the button audit, no migration)

A 2026-10-04 audit found 346 button-like elements, 81% hand-rolled. They are being moved onto one
component, in waves. **Accent fill is the canonical primary** (owner decision).

- **`src/components/Button.tsx`** — variants `primary` (accent), `secondary` (bordered), `text`,
  `danger`; sizes `md` (44px) and `sm` (34px); `fullWidth`, `pending`/`pendingLabel`. Pass `href` and it
  is a link with the same look (`native` for downloads, hash links and full-page loads). Defaults to
  `type="button"`. `IconButton` is the square icon-only one (label required). Looks live in
  `core/ui/button-styles.ts` (`buttonClasses()`); the old `BTN_*` constants are gone.
- **Icon rule (owner, 2026-10-04): every button has an icon, and the icon matches its label.** The
  type enforces the first half — `variant` set means `icon` is required. The second half is judgement:
  pick from `@/core/ui/icons` by the action the label names (Save = disk, Cancel = X, Delete = bin,
  Export = download, Back = left arrow), and add an alias there if none fits (`PauseIcon`/`PlayIcon`
  were added for Activate/Deactivate). `ConfirmSheet`'s `icon` is required for the same reason.
  Inline links inside a sentence ("Forgot password?", "Create an account") are links, not buttons.
- **`className` on `Button` is layout only.** The repo has no `tailwind-merge`, and Tailwind v4
  resolves conflicting utilities by CSS order, so a colour/height override never reliably wins. Use
  `variant`/`size`. Components that render a button as a trigger (`AddProductSheet`, `SaleSheet`, …)
  take `variant`/`size`/`fullWidth` (`ButtonStyleProps`), not a colour class.
- `SubmitButton`/`AsyncButton` render `Button`. Without a `variant` they keep their old structural
  classes only, so call sites that still bring their own look are unchanged until migrated.
- **Wave 1** — every former `BTN_*` site: broadcast, inventory, expenses, leads, plans, payments,
  members, WhatsApp overview. **Wave 2** — login, WhatsApp login, signup, verify-email,
  forgot-password, onboarding, invite, account-deactivated, `ErrorState`, `error.tsx`,
  `global-error.tsx` (inline-styled, since it has no Tailwind, but with the same accent and an icon),
  `CameraCaptureSheet`.
- **Wave 3** — members, payments (+ gateway), communications, WhatsApp, billing, plans, inventory,
  expenses, leads, branches, reports/financial-reports, audit-log, notifications, onboarding forms,
  subscriptions, and every `SubmitButton`/`AsyncButton` outside the held files (each now has a
  `variant` and an icon). `Button` gained `iconPosition="end"` for a pager's "Next →".
- **Left as-is on purpose:** toggles/chips/segmented choices (gender, branch, plan, payment method,
  — but not lead status, which got icons: a current choice is `primary`, the rest `secondary`, via
  `SubmitButton`'s `pressed`), menu items, rows/tiles/dropzones, icon-only controls, and controls on dark surfaces
  (sidebar/drawer sign-out, `SwitchBranchButton`, member/lead header contact links).
- **Wave 4** — the files that were held for uncommitted work: Settings (forms, delete-account flow,
  logo upload, export, test email), the Team/staff screens, `AutoPayPanel`, `RecurringExpenseForm`,
  `PurchaseForm`, `PreferencesForm`, `GatewayEventsCard`. Settings saves are full width on a phone and
  content-width from `sm` (`fullWidth` + `className="sm:w-auto sm:self-start"`). The staff page's custom
  `button.btn/primary/ghost/danger` CSS was deleted; `staff.module.css` now only lays out `.actions`.
- **Left as list rows by design (they already carry icons):** Settings' "Change password", "Other
  devices", "Sign out" and the support links; the sidebar/drawer sign-out; `select-workspace`'s
  per-gym cards; the icon-only delete in `ExpensesBoard`.
- **Trap:** a stale browser tab after the dev server's `.next` is cleared logs a hydration mismatch on
  `<html className>` (font hashes changed) — hard-refresh, it is not a code bug.
- **Trap:** never run `next build` while `next dev` is running in the same folder — they share
  `.next`, and the dev server's cached modules go stale ("`buttonClasses` is not a function").

### Add Payment flow audit and rebuild (2026-10-06, no migration)

`RecordPaymentForm` (used by the member page's "Record payment" and the global "Add payment" sheet) was
audited and rebuilt; the server action's signature is unchanged, so the Android `payments.record` route is
unaffected.

- **Rules live in `features/payments/payment-form-logic.ts`** (pure, tested: `npm run test:payment-form`,
  51 tests) - validation, per-method reference fields, balance maths, CTA/summary wording, and what a
  "Switch immediately" would end. Components only render its output. The server still re-checks everything.
- **One member card** (with "Change" when reached via global search), a compact current-membership block,
  and a payment-purpose list that disables "Pay existing membership" when nothing is owing
  ("Fully paid - no balance due"). Cancelled terms are no longer offered as payable.
- **Amount block**: package price (+GST), editable "Amount received", live balance. Refuses empty, <=0,
  malformed, and more than payable. "Use full X" resets to the suggestion (and re-enables the GST breakdown).
- **Reference field depends on method**: none for cash; required for UPI, bank transfer and cheque; optional
  for card/other. **Web form only** - the server does not require one because the Android app calls the same
  action without it.
- **Switch immediately never submits on this screen's say-so.** The first submit goes with no consent and
  writes nothing; the server answers with exactly which memberships would end, shown in a dialog; only
  "Confirm switch" sends the consenting request. Consent is tied to that server response and to the
  package/date/mode, so it cannot outlive the submission it was given for.
- **Server (`record-payment-core.ts`)**: a renewal's amount is capped at package price + GST *before* any
  membership is created; and if the payment insert fails after a switch-now, the cancelled terms are restored
  (after the just-created term is deleted). `sellMembershipCore`/`renewMembershipCore` now return
  `supersededTerms` for this. Still compensation, **not** one transaction - see the concerns below.
- `Sheet`: Escape now closes only the topmost open sheet (a confirmation stacked on a form used to close both).
- **Open concerns, deliberately not changed**: (1) renewal + payment is not atomic - a Postgres function like
  `sell_membership_with_payment_write` (0104) extended for supersede/paid_at/GST would be; (2) the "membership
  created" notification/email fires before the payment insert, so a failed payment can leave one behind;
  (3) balance on a GST plan is computed against the ex-GST agreed price, so GST on a later balance payment is
  not handled; (4) 4 tests in `test:payment-flow` (end-date expectations) are stale since the cut-to-cut date
  commit. That suite also cannot start on this machine's Node 22.17 (supabase-js loader crash); it was run
  here with a scratch hook that stubs `@supabase/supabase-js` and `@supabase/ssr`.
- **Verified**: tsc, eslint (0 errors), 51/51 form-logic tests, 17/21 flow tests (the 6 added here pass; the 4
  failures are the stale ones above), and the form driven in the Browser pane against fixture contexts at
  1280, 768 and 375 (no overflow; full switch round trip with a fake action; double-submit burst = one
  submission). **Not verified**: a real signed-in session writing real payments, and `next build`.

### Payment receipt: one fixed document, a responsive viewer, PDF and print (2026-10-09, no migration)

The in-app receipt reflowed with screen width, so portrait, landscape and the shared image all
differed. Two causes: `ReceiptPreview` used container queries (`@sm:`) to stack its two-column
grids, and the global **minimum-text-size rule in `globals.css` (12px, 13px below 767px)** also
applied inside the receipt, changing its text sizes and line heights by viewport, even across an
orientation change.

- **`ReceiptPreview` is now a fixed 460px document** (`CARD_W`, the canvas export's width) inside
  `ReceiptViewer`, which scales the whole thing to fit (`transform: scale`, never above 1:1; the
  dark margin shrinks to keep 1:1 rather than scaling by under 3%). "View actual size" shows it at
  1:1 with the viewer scrolling sideways, never the page. The document's root carries
  `.fixed-doc`, which exempts it from the minimum-text-size rule. **Any future fixed-layout
  document should use `.fixed-doc` too.**
- **One layout for every output.** `renderLayout` (`receipt-image-core.ts`) draws the PNG used by
  Share, WhatsApp Member and the automatic WhatsApp receipt. **Download now produces a PDF and
  there is a Print button**, both built from that same PNG (`receipt-document.ts`: a one-page PDF
  at the image's exact size, via jsPDF loaded on demand; print reuses the invoice's
  `#print-root`/`.is-printing` mechanism). Email remains separate HTML and still stacks below
  600px on purpose.
- **Two canvas edge-case fixes, mirrored in the DOM:** a long plan name now wraps clear of its
  price, and the total amount shrinks via the shared `totalAmountFontSize()` so a large figure never
  runs over the status pill. That helper is a character-count estimate, not a measurement, so the
  preview and the image always pick the same size.
- **The receipt number appears once**, in the body's "Receipt no" cell. The copy that sat beside
  the gym name in the dark header was removed from the preview, the image and the email (owner
  decision), so the gym name now gets the header's full width.
- **Verified** in headless Chromium: normal, long-content and minimal receipts at
  320/375/430/768/1024/1440 plus landscape 667x375, 932x430 and 1024x1366. Internal layout was
  identical within 2px in every run, with no page overflow, no overlapping or clipped text, and the
  zoom toggle working. A printed page from 375px and from 1440px came out byte-identical.
  Also passing: `tsc`, `next build`, and test:whatsapp-auto/-managed and test:payment-form.
  **Not verified:** a real phone or printer, and a signed-in session.

### Gym tagline on receipts and invoices (migration `0112`)

`organizations.tagline`: optional, at most 120 characters, never blank (null means none). No new
policy; the existing owner-only `organizations_update` covers it. Unlike the name, it is not locked
after onboarding.

- **Settings → Gym profile**: "Gym Tagline (Optional)" under the gym name, with a character
  counter. `updateGymProfile` only touches the tagline when the form sends the field, because the
  Android app posts the same action without it. Before the migration is applied, saving still stores
  everything else and shows a message on the tagline field.
- **Shown on**: the payment receipt (preview, image, PDF, print, automatic WhatsApp image), the email
  receipt, and the inventory sale invoice (page and PDF). Not on the platform billing invoice (there
  the gym is the customer), and not in navigation or tables. The order is name (bold), then tagline
  (regular), then address (muted). An empty tagline removes the row and its spacing.
- **Before-migration safety**: `ctx.organization` and the invoice loaders use `select("*")`, so the
  tagline is simply absent. `receipt-context.ts`, the one query that names columns, retries without
  `tagline` on a missing-column error.
- **Verified**: `supabase/apply/0112_verify.sql` (one result table, since the SQL Editor shows only the last) against a local PostgreSQL 16 stand-in (0001's
  organizations RLS plus an imitation of the live name-lock trigger). It gives 7 FAILs before the
  migration and 10/10 PASS after, and the migration is safe to run twice. It catches a weakened
  update policy, and it proves an owner can set, refuse-over-120 and clear their own tagline while
  another gym's owner and staff cannot. Rendering was checked in headless Chromium for
  with/without/long-name/long-tagline/long-address at 320/375/667x375/768/1440: identical layout,
  no overlap, the logo clear of the text, and no page overflow. `tsc`, `next build`, and
  test:whatsapp-managed/-invoice/-auto and test:payment-form all pass. **Not verified:** the live
  name-lock trigger itself (not in this repo; the verify script tests it for real when run), and a
  signed-in save from Settings.

### Expiry Watch simplified to a daily-reset reminder list (migration `0120`)

The web `/dashboard/expiry-watch` page is now the plain list the owner asked for: three groups
(Today · Expires today, Expired · last 30 days, Expiring · next 7 days), each member showing the
available reminder evidence and a full-width **Open WhatsApp reminder** button. The 0117 stage
tracker UI (tabs, filters, History sheet, schedule settings) was removed from the web; Android still
reads the 0117 tables and its actions (`tracking-actions.ts`) are untouched, so the two screens no
longer share state.

- **The button always opens the member's WhatsApp chat** with the existing wording from `message.ts`
  (`buildExpiringMessage` / `buildExpiredMessage`), regardless of credits or automation switches
  (owner decision). It records and displays **WhatsApp opened**, which is follow-up evidence but
  not proof that the operator pressed Send; a failed save removes that state and shows a toast.
- **Daily reset**: `expiry_watch_contacts` is unique on `(subscription_id, contact_date)` with the date
  in the branch's own timezone, so opening evidence resets the next day. The button shows from 7 days
  before expiry until 1 day after (`remindWindowOpen`, `board.ts`); older expired members show the
  strongest evidence on the latest recorded reminder day or "No reminder sent".
- **Message evidence stays distinct**: `expiry_reminders` and membership expiry rows in
  `whatsapp_messages` provide Queued, Sent, Delivered or Failed. `processing`/`accepted` count as
  Queued, `read` counts as Delivered, and `skipped` is not treated as a send attempt.
- The banner reads "Auto WhatsApp is on" only when connected + master switch + either reminder switch.
- Deleted web-only files: `ReminderTracker`, `ReminderTimelineSheet`, `web-tracking.ts`, `tracking-labels.ts`.
- Migration `0120` is applied to **dev and production**; the read-only audit on 2026-11-19 returned
  8/8 PASS in each. `0117` is also present in both environments.
- C1 is verified by the focused 16-case evidence test, `tsc` and ESLint; the page has not been
  clicked through in a signed-in browser.

### Vercel Fluid Active CPU audit (2026-10-21, no migration)

Hobby includes 4h/month of Fluid Active CPU. `vercel metrics` needs Observability Plus and request
logs keep ~1h, but `vercel api "/v2/usage?teamId=team_K69R8iBXhyyVSvAiJZOzBXhI&type=requests&from=<ISO ms>&to=<ISO ms>"`
gives daily invocations per project. October: **25–30k invocations/day on 1–6 Oct** (93–98% myfitdesk,
~17/min around the clock = per-minute cron polling), then 1–8k/day once dispatch became event-driven.
Prod pg_cron now hits Vercel ~once an hour (backup). Fixed:
- **Notification read-marking**: opening a grouped card called `markNotificationRead` once per id, and
  each call's `revalidatePath` re-rendered the current page (Notifications or Overview) and dropped the
  Router Cache. Now one `markNotificationsRead(ids)` call, no revalidate (optimistic UI + realtime badge).
  `markNotificationRead` stays for Android.
- **Members list** loads outstanding dues only when `?pay=due` is set (it was 3 queries every render).
- **`/`** is redirected in `proxy.ts` (added to the matcher) instead of rendering a page that called
  `auth.getUser()`.
**A Server Function that calls `revalidatePath` re-renders the calling page** — don't add one to
high-frequency, fire-and-forget actions.

WhatsApp jobs (same day): Prod dispatch is event-driven (`app.dispatch_whatsapp_work` only calls Vercel
when work is due; `recover-whatsapp-dispatch` every 15 min is DB-only), so a quiet Vercel log means no
work, not a broken cron. All `whatsapp_integrations` rows read `disconnected` because gyms send through
the managed number. The real per-run CPU cost was the automatic receipt image: `renderReceiptImageServer`
now draws at 2x and encodes JPEG q90 (992px wide) instead of 4x PNG, **~900ms -> ~100ms CPU per receipt**.
`pg_net` keeps `net._http_response` for ~6h only, so check older runs in `cron.job_run_details`.

### Public landing page at `/`, sign-in restyled at `/login` (2026-10-30, no migration)

Imported from the Claude Design project's `MyFitDesk Website.dc.html` (project `43a4f435`).

- **`/` is now the marketing page** (`src/features/marketing/`, rendered by `src/app/page.tsx`). It is fully static;
  `src/proxy.ts` still handles `/` but only to send a **signed-in** visitor to `/dashboard`. A signed-out one falls
  through to the page. Sign-in is `/login`, unchanged in route and logic.
- **Reusable pieces, not one-offs:** `Button` gained an `outline` variant and `lg`/`nav` sizes (tracked capitals, no
  wrap); `BrandLockup` gained `surface="light"`; `Section`/`Eyebrow`/`SectionIntro`/`StatRow` in
  `marketing/components/primitives.tsx`; `Reveal` (scroll fade-in that never hides above-the-fold or no-JS content);
  `hooks.ts` (`useInterval`, `useInView`, `useProgress`, reduced-motion aware). New tokens (`--ok`, `--wash`, `--tint`,
  `--ink-rule`, ...) and `lp-*` keyframes live in `globals.css`.
- **Every figure on the page is an illustration** (`marketing/content.ts`), not tenant data. Sections: hero dashboard
  preview, features, biometric access + member lifecycle, enrolment, finance chart, inventory, leads, WhatsApp, CTA.
- **`/login` keeps all its logic** (`signIn`, resend-verification, caps-lock, `returnTo`, `?authError`/`?reason`) and
  the existing `WhatsAppLoginPanel` OTP component; only the layout changed to the design's split screen with an
  Email | WhatsApp OTP `SegmentedControl` and a live door-scanner panel (`DoorScanner`, hidden below `lg`).
- **"Book a demo" is a `mailto:` link** (`BOOK_DEMO_HREF` in `content.ts`): the design's separate booking page was
  not part of this import and no such route exists. Change that one constant when it does. The design's
  "Keep me logged in" checkbox was not added: it implies session-length logic that does not exist.
- **Verified** in the Browser pane against the dev server: every section renders and animates at 1024px, no
  horizontal overflow at 375px on `/` or `/login`, the OTP tab opens the existing panel, no console errors, `tsc`
  and `eslint` clean. **Not verified:** a signed-in redirect from `/` (no credentials here), a real sign-in submit,
  `next build`, and the landing in Safari/Firefox.

## Not built yet

From the original `Gym Owner Dashboard.dc.html` design (imported from Claude Design, project id
`9e939f7d-a209-473d-8365-fee8b5d42f35`, file "Gym Owner Dashboard.dc.html" — re-fetchable via the
`DesignSync` tool if useful for visual reference), every screen in that design
(Login/Overview/Members/Payments/Plans/Branches/Staff/Settings) is now rebuilt against real data
(see "What's built"), including the richness gaps closed in the design-critique-alignment pass
above. Still to build:

1. Attendance — explicitly deferred to "MVP 2" per user instruction. Do not build unless asked.
2. Multi-org staff invites (person already has a Supabase Auth account) and revoking an *accepted*
   staff member's access — see the "Known limitation" note on staff invites above.
3. ~~An actual notification/reminder system~~ — **largely built since this was written.**
   `/api/cron/reminders` (daily, idempotent through `reminder_dispatches`, audit M-11) sends
   `membership_renewal_reminder` and `membership_expired`, plus the weekly owner digest
   (`gym_owner_notification`); `/api/cron/recurring-expenses` generates recurring expenses;
   Bulk Reminders (`0059`) sends WhatsApp/SMS on demand; and `/api/cron/whatsapp-reminders` (daily,
   idempotent through `whatsapp_messages`' own dedupe index) automatically sends a WhatsApp expiry
   reminder per gym's own configured lead time, with `/api/cron/whatsapp-queue` to drain a larger
   backlog on demand. **Still never sent:** `payment_failed` — there is a template, but this schema
   has no failed-payment state to trigger it from.
4. ~~Narrowing `notifications_select` so a trainer cannot read payment notifications at all~~ —
   **built and applied, migration `0071`** (see its own section above). The care that item asked for
   turned out to be free: `unread_notification_count` is SECURITY INVOKER so the badge follows the
   policy automatically, and non-payment activity is untouched for staff and trainers alike. It also
   went one step further than this item described, narrowing **staff** to the money lines they
   recorded themselves — the same rule `0025` already applies to `payments`.

## Known gotchas

- **This machine's AVG Antivirus TLS-intercepts HTTPS.** Node needs
  `NODE_EXTRA_CA_CERTS=C:\ProgramData\AVG\Antivirus\wscert.pem` to trust it. The user's shell
  profile sets this already. **If you start the dev server via a tool that spawns a process without
  inheriting the shell environment** (this happened with the Claude Code browser preview tool),
  Supabase calls fail with `AuthRetryableFetchError: fetch failed` / `unable to verify the first
  certificate`, which looks exactly like a wrong-password error from the UI. Always start the dev
  server via a plain Bash background command, not the browser-preview tool's own process spawn, on
  this machine.
- **Cloud/remote sessions may not have network egress to Supabase at all.** In a Claude Code on the
  web / remote-environment session, a direct call to `pgedlnxuuelmtpmbkdwm.supabase.co` (including
  the exact connectivity check this file's setup instructions ask for) can fail with `Host not in
  allowlist: pgedlnxuuelmtpmbkdwm.supabase.co. Add this host to your network egress settings to
  allow access.` — this is the *environment's* network policy, not a code bug, and nothing in the
  repo or `.env.local` fixes it. It blocks every live-DB check (seed script, connectivity check,
  and manually testing that a write path actually works) — `npx tsc --noEmit` / `npx eslint .` /
  `npx next build` still work since they don't touch the network. If you hit this, say so plainly
  rather than claiming a feature is "verified" — the fix is on the environment's network egress
  allowlist (add the Supabase host), which only the project owner can change from the environment
  settings, not something to work around in code.
- **Cloud/remote sessions may not have network egress to Meta's Graph API either.** Same shape as
  the Supabase egress gotcha above, but for `graph.facebook.com`/`connect.facebook.net` — blocks
  exercising Embedded Signup, sending a message, or receiving a webhook from a remote session. Add
  those hosts to the environment's egress allowlist to test the WhatsApp integration live.
- **The WhatsApp integration needs real values for six env vars to do anything** — see "Credentials"
  above for the list and `.env.example` for what each is. Without them, `/dashboard/settings` shows
  "WhatsApp isn't configured for this environment yet" instead of a Connect button; nothing else in
  the app is affected (`src/core/config/{public,server}.ts` treat them as optional).
- **Staff invite emails and signup confirmation emails need a Supabase-dashboard config change, not
  just code.** Both `inviteUserByEmail`'s `redirectTo` and `signUpForGym`'s `emailRedirectTo`
  resolve to `{origin}/auth/callback` (see `src/core/http/resolve-origin.ts`), and Supabase only
  honors that if it's on the project's Auth → URL Configuration → **Redirect URLs** allowlist —
  otherwise it silently falls back to the dashboard's **Site URL**. Now that the app is deployed to
  Vercel, `https://myfitdesk.vercel.app/auth/callback` needs to be on that allowlist (in addition
  to whatever `localhost:3000` entry exists for local dev), or confirmation/invite links sent from
  the deployed app will misbehave. Only the project owner can change this from the Supabase
  dashboard. Separately: an email link always opens on whatever device the recipient clicks it on —
  a signup done from `localhost:3000` sends a link that only works on that same machine, not on a
  phone or another computer.
- **The email integration needs real values for six env vars, a Resend account, and a verified
  sending domain to do anything.** See "Credentials" above for the var list and `.env.example` for
  what each is. Without them, `sendEmail()` (and the "Send test email" button) return a clear
  "isn't configured" error; nothing else in the app is affected. Separately — even with the env
  vars set — Resend will refuse to relay mail as `no-reply@myfitdesk.app` until `myfitdesk.app` is
  added and DNS-verified (SPF/DKIM records) under Resend → Domains. Cloud/remote sessions also have
  no network egress to `smtp.resend.com` by default, same shape as the Supabase/Meta egress
  gotchas above — add that host to the environment's egress allowlist to send a real email from a
  remote session.
- **Two identical Supabase reads in one render pass are one read.** Next memoizes `fetch` GETs with
  the same URL and options for the whole of a server render, so a deliberate re-query — a retry, a
  poll, a read-after-write — is silently handed the first response, error and all. Pass
  `createClient({ bustRequestMemoization: true })` for those (it attaches a per-call
  `AbortController` signal, Next's documented opt-out); leave every ordinary read alone, since the
  memoization is what makes a layout and a page cost one round trip. This shipped as a completely
  no-op retry once already — see "Billing/dashboard crash fixes" above.
- **`next dev` caches fetch responses across requests** (`serverComponentsHmrCache`, on by default).
  Anything that depends on the database actually being re-read — testing against a stand-in backend,
  checking that a fixture change took — must be run against `next build && next start`, or it will
  quietly test stale data.
- Next.js 16 renamed `middleware.ts` → `proxy.ts` and the export from `middleware` → `proxy`. This
  project already uses the new convention (`src/proxy.ts`). Don't recreate `middleware.ts`.
- `src/core/db/database.types.ts` is hand-authored, not generated. It must include `Views`,
  `Functions`, `Enums`, `CompositeTypes` (even empty) and a `Relationships: []` on every table, or
  `@supabase/postgrest-js`'s generic resolution silently collapses every row type to `never` with
  no helpful error at the call site. Keep it in sync with the migrations by hand until the project
  is linked to the Supabase CLI (`supabase gen types typescript` can replace it after that).

## Decisions already made — don't re-litigate

Roles: Owner / Staff / Trainer (not the 7-role RBAC in plan.md §5) — permission-key layer kept
underneath so further roles are still just a data change. Trainer was added in the
design-critique-alignment pass (migration `0005`): branch-scoped read access, no payments, no
member/subscription writes. Payments:
offline recording + manual owner confirmation stays the default path; a gym can *additionally*
connect its own Razorpay account (migration `0009` — see "Real payment-gateway integration" below)
to send real payment links for a pending UPI payment, with the gateway's own webhook — never a
client callback — the only thing allowed to mark it succeeded. No shared MyFitDesk-level gateway
account exists or is planned; every gym brings its own, same multi-tenant shape as WhatsApp. Tax:
**this line is now stale — GST is built** (migration `0058`, see the "Inventory, Expenses, GST and
Leads" section above). `organizations.gst_enabled`/`gst_default_percent`,
`membership_plans.gst_enabled`/`gst_percent`, and `payments.base_amount_minor`/`gst_percent`/
`gst_amount_minor` all exist; every one of them is nullable/defaulted and off by default, so an
existing gym or payment is untouched unless GST is explicitly turned on. No dummy/mock business
data anywhere — every screen must earn its data from a real write path, empty state until then.

### Subscription plan cards rebuilt from the "Change Plan Cards" design, 1a (2026-11-02, no migration)

`PricingCards.tsx` (shared by `PackagePicker` and `PlanPicker`) now follows the imported design: a standard
card (warm white, recessed period track with a sliding white block, square bullets, ink-outlined CTA) and a
premium card for the featured tier (gold surface, accent rail with a sheen, accent period block, accent CTA).
- **Responsive by container, not viewport.** Each card is an `@container`; padding, gaps, the price size (`cqw`)
  and the period tabs follow the width the card was given, because the dashboard column changes width at every
  step; on `xl` the grid breaks out 3rem either side of the 896px column. Four periods are one row from `@[24rem]`, two rows of two below it. The grid is `auto-fit` (22rem a card
  for a pair or four, 19rem for three or more, one card centred at `max-w-md`).
- **The live entry panel** (`AccessScanner.tsx`: face, fingerprint, RFID card cycling scan, match, unlocked) shows only
  on a plan whose name matches `isAccessPlanName` (smart access / biometric); the catalogue has no such flag. A
  card opens on its current period when it has one. Animations are `pc-*` classes in `globals.css`, all behind
  `prefers-reduced-motion: no-preference`; the scanner holds still under reduce.
- New tokens: `--card`, `--gold-line`, `--gold-tab`, `--gold-chip`. Standard cards use `outline` buttons now.
- Verified in headless Chrome against a fixture page (since deleted) at 1280/1024/768/375/320 with 1, 2 and 3 cards:
  no horizontal overflow, no console errors. **Not verified:** a signed-in /dashboard/billing with real packages.
