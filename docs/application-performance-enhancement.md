# Application performance enhancement plan

Created: 6 October 2026. Status: proposed work; implementation has not started.

## Which pages should become faster?

**Start with Overview, Transactions and Members.** These have specific opportunities in the current code. Shared dashboard improvements can also reduce the first-load cost of WhatsApp, Financial Reports, Notifications and Settings. Those other pages did not show a persistent slowdown during the audit.

| Page | What the audit showed | What this plan should improve | Priority |
| --- | --- | --- | --- |
| **Overview** `/dashboard` | One browser transition still showed Loading after about four seconds; a repeat reached the greeting in 0.73 s. HTTP responses took 1.09–1.41 s. | Show useful cards sooner; prevent recent activity and secondary widgets from delaying unrelated cards; investigate the intermittent delay. | First |
| **Transactions** `/dashboard/payments` | HTTP responses took 0.74–0.79 s; one browser transition took 1.81 s to the heading. Code performs several dependent query stages and one balance RPC per membership. | Reduce database requests and serial waits, especially when displaying more transactions. | First |
| **Members** `/dashboard/members` | HTTP responses took 0.91–1.02 s; browser transition took 1.12 s. Only 20 members were displayed, but the code can process up to 2,000 before pagination. | Reduce work for each list visit and filter change; keep larger gyms responsive. | Next |
| **WhatsApp** `/dashboard/whatsapp` | Audited default-page HTTP responses took 0.66–0.71 s. Other tabs were not benchmarked. | Benefit from smaller shared dashboard code and fewer shared-shell queries. Investigate tab-specific work only if a trace shows a problem. | Shared improvements |
| **Financial Reports** `/dashboard/reports` | One HTTP response took 0.87 s. All report types were not benchmarked. | Benefit from shared improvements; avoid adding work to the dashboard shell. | Shared improvements |
| **Notifications** `/dashboard/notifications` | One HTTP response took 0.75 s. | Benefit from shared improvements while preserving live updates. | Shared improvements |
| **Settings** `/dashboard/settings` | One HTTP response took 0.39 s; no persistent slowdown was observed. | Benefit from shared improvements. No separate rewrite is justified yet. | Shared improvements |

HTTP times include network travel and the complete streamed response, but exclude browser hydration, fonts, images and interaction readiness. Browser observations include automation overhead. These are small samples, not historical comparisons or p95 measurements.

**Expected outcome:** faster access to useful dashboard information and fewer unnecessary downloads/queries. The amount of improvement must be measured after implementation. No fixed speed increase is promised.

Login is a separate diagnostic item: the existing password-auth API took 0.49–2.21 s, but the full browser login was not timed. Plans, member details, Add Member, inventory, leads, staff and billing do not have page-specific performance evidence from this audit. They may benefit from shared changes, but should not be described as proven slow pages.

## 1. Identify the cause of intermittent Overview loading

The four-second delay is an observed symptom. Heavy JavaScript and database query stages are optimization candidates; neither has been proved to cause that particular delay.

- [ ] Record the deployed revision, device, network, route, branch scope and whether the visit is a first load or an in-app navigation.
- [ ] Capture one slow page/RSC request alongside a browser performance trace. Measure response headers, useful content, hydration and interaction readiness separately.
- [ ] Correlate the request with Supabase query timing using the existing performance infrastructure. Current production route-handler telemetry does not measure dashboard page rendering, and the audit found no persisted page-query spans.
- [ ] Distinguish slow server/query work, a connection delay and client rendering before choosing a fix for the intermittent spike.
- [ ] Develop timing capture in dev first. If production capture is necessary, use a short, sampled observation window with automatic expiry. Do not leave every query writing telemetry indefinitely.

**Acceptance:** a captured slow request identifies where the delay occurs, or the unresolved cause is explicitly retained in the delivery notes. A faster average alone must not be reported as proof that intermittent loading is fixed. Timing data contains no passwords, cookies, tokens, member details or request bodies, and diagnostics do not appear on owner-facing screens.

## 2. Reduce shared dashboard first-load work

Applies across dashboard routes where the shared navigation and payment trigger are rendered. The audit measured 429 KiB of compressed, directly referenced JavaScript/CSS on Overview. This excludes fonts, images and later route assets.

### Load payment and member forms when needed

`AddPaymentGlobalSheet` currently imports `RecordPaymentForm` and `AddMemberForm` statically.

- [ ] Keep the payment trigger and lightweight sheet shell immediately available.
- [ ] Split the full payment form and Add Member wizard into deferred client chunks, loaded when the corresponding step is opened.
- [ ] Show a clear loading state for the requested form. Preserve typed search text, selected member, validation, focus, close/reopen behavior and submission state.
- [ ] Measure the initial bundle before and after. Avoid attributing the entire largest chunk to these forms: the largest audited chunk contains Supabase Auth code.

**Acceptance:** the initial dashboard no longer downloads the deferred form implementations solely because their trigger is present. Total initial compressed bytes decrease, and opening either form remains responsive and functional on phone and desktop.

Relevant files: [payment sheet](../src/features/payments/components/AddPaymentGlobalSheet.tsx), [dashboard navigation](../src/app/dashboard/dashboard-chrome.tsx), [Overview](../src/app/dashboard/page.tsx).

### Reuse subscription data in the shell

Session resolution reads the organization's subscription. `AutoPayPriceBanner` then queries the same subscription for renewal-price fields.

- [ ] Include the banner's required fields in the existing session query and expose a small typed result.
- [ ] Pass that result to the banner instead of issuing another subscription read.
- [ ] Preserve the existing banner conditions, billing behavior and missing-schema/error fallback behavior.
- [ ] Keep notification and report-badge queries parallel, as they already are.

**Acceptance:** the standalone banner subscription query is removed on applicable owner dashboard requests, and the banner displays the same information. No cross-user cache or relaxed authorization is introduced.

Relevant files: [session context](../src/core/auth/get-session-context.ts), [dashboard layout](../src/app/dashboard/layout.tsx), [AutoPay banner](../src/features/billing/components/AutoPayPriceBanner.tsx).

## 3. Make Overview's useful content available sooner

The stats component awaits an eleven-function batch, then enriches recent activity before returning its cards. An existing Suspense boundary shows a skeleton, but actual cards can still wait for secondary data.

- [ ] Separate core membership cards, financial cards and recent activity into appropriate independent streaming boundaries.
- [ ] Start independent work concurrently. Keep request-scoped reuse for identical membership/revenue data instead of loading it again for each component.
- [ ] Allow recent activity, leads, inventory alerts and plan usage to finish independently where their dependencies permit.
- [ ] Keep accurate placeholders while balances/counts are loading. Never show zero, "No outstanding dues" or an empty activity list merely because its query has not completed.
- [ ] Preserve consistent branch scope, IST dates, membership status calculations, financial permissions and realtime invalidation.

**Acceptance:** a deliberately delayed activity query in a focused dev check does not delay completed membership cards. Financial totals and dues remain correct. Before/after browser measurements demonstrate earlier useful content; the greeting alone is not the success metric.

Relevant files: [Overview page](../src/app/dashboard/page.tsx), [dashboard queries](../src/features/dashboard/queries.ts), [membership dues](../src/features/payments/membership-dues.ts).

## 4. Reduce Transactions query stages and balance fan-out

Transactions currently loads its initial data, then member/subscription/receipt metadata, then one `subscription_paid_minor` RPC per unique membership, and finally unresolved gateway events for owners.

- [ ] Start the independent unresolved-gateway-events read alongside the initial batch instead of after balance calculations.
- [ ] Resolve paid totals for the displayed memberships in a bounded batch rather than one RPC per membership. Retain the existing authorized aggregate semantics, especially for staff who cannot read colleagues' payment rows directly.
- [ ] Consider embedding member/subscription display fields in the main payment query where supported, without broadening access or returning unnecessary fields.
- [ ] Keep receipt details and balances correct for partial payments, refunds, voids, future memberships and dues without a payment row.

**Acceptance:** balance-request count does not grow one-for-one with displayed memberships. Independent gateway work is absent from the serial dependency chain. A focused comparison for 4, 25 and 50 displayed transactions confirms equal totals and fewer queries; larger samples use dev fixtures, not production writes.

Relevant files: [Transactions page](../src/app/dashboard/payments/page.tsx), [payment queries](../src/features/payments/queries.ts), [membership dues](../src/features/payments/membership-dues.ts).

## 5. Reduce Members work before pagination

The current query can load up to 2,000 members, fetch their terms and resolve every member's photo before filters and pagination select the visible rows. The audit account's 20-member list does not establish a large-gym problem, but the implementation scales with the whole fetched list.

- [ ] First move photo URL generation after filtering, sorting and pagination so it processes only visible members.
- [ ] Then design database-side filtering/pagination with a reliable count and the existing derived membership-status rules. Filtering must occur before pagination.
- [ ] Return only the membership summary and dues information required for the selected page/filter, while retaining correct overall statistics.
- [ ] Preserve status, plan, expiry, joining-date, search and due filters; stable sorting; page-size preference; archived-member behavior; future renewals; and frozen memberships.
- [ ] Retain disabled automatic prefetching for member-detail links. Do not restore loading every visible detail page as a shortcut.

**Acceptance:** photo resolution runs for visible members only. After database pagination is implemented, list data and term retrieval are bounded to the page/filter rather than the entire branch. Focused dev fixtures at small and larger gym sizes return the same ordered results/counts as the current rules.

Relevant files: [Members page](../src/app/dashboard/members/page.tsx), [member queries](../src/features/members/queries.ts), [avatar storage](../src/core/storage/avatar-storage.ts).

## Production database follow-up

The read-only database check on 6 October confirmed production Supabase in Mumbai (`ap-south-1`), matching the Vercel region observed in the HTTP audit. CPU averaged about 1.85% non-idle over a short observation window; connections were 7 against a configured limit of 60, with no blocked sessions. A region move or capacity upgrade is not justified as the first fix by these samples.

- [ ] Correlate historical outliers with a captured slow page request: `unread_notification_count` averaged 18.19 ms but reached 1,163 ms; one subscription end-date/group lookup averaged 27.13 ms but reached 1,160 ms. Do not attribute either to the four-second Overview delay without a trace.
- [ ] Review the five Supabase auth-function policy warnings and 16 overlapping permissive-policy warnings in dev. Prioritize policies actually present in slow plans, preserve access semantics and use focused owner/staff permission checks.
- [ ] Choose any new indexes from real query plans and expected data growth. Small-table scans and foreign-key index candidates alone do not justify adding indexes everywhere.
- [ ] Compare capacity and temporary-write counters during the actual slowdown before changing compute or database memory settings. Retain reset timestamps and distinguish database time from network/page rendering.

Evidence and limits: [production database check](./prod-database-performance-audit-2026-10-06.md).

## Delivery order and validation

1. Capture a controlled baseline and add the diagnostic capability needed to understand the intermittent delay.
2. Implement shared form splitting and subscription-query reuse.
3. Implement Overview streaming and Transactions query reduction.
4. Implement visible-page photo resolution, then the more involved Members pagination work.
5. At the completion milestone, compare the same routes, account/fixtures, device, network and cache state. Verify production only after the changes have been deliberately released.

During development, use type checks, quick UI checks and focused correctness checks for changed calculations. Reserve a production build/bundle comparison and broader performance validation for the completion milestone; do not run full builds after each UI edit.

Record before/after initial compressed bytes, request/query counts, time to useful content and form interaction readiness. Keep first loads separate from repeat navigation, desktop separate from phone, and default-branch routes separate from explicit branch routes. Do not present a few controlled runs as a p95 result.

Work is complete only when query/bundle improvements are demonstrated, financial and membership behavior is preserved, and the intermittent-delay investigation has a clear outcome. If that cause remains uncaptured, document it as outstanding rather than claiming the application is fully fixed.

## Implementation constraints

- Keep Supabase authentication, organization/branch scope and existing RLS protections intact. Do not use privileged clients to bypass permissions for faster page reads or cache personalized content across users.
- Keep `Select`/`SearchableSelect`, `DatePicker` and `TimePicker`; preserve keyboard and phone/tablet behavior.
- Read the installed Next.js guides before implementation. Verify framework APIs against the repository's installed version.
- If database work is required, inspect both `supabase/migrations` and `supabase/apply` and allocate the next unused four-digit serial. Do not allocate a number in this plan, edit applied history or deploy schema changes as part of documentation work. Pass the intended project reference explicitly.
- Deliver FitDeskApp code to `dev`; never push to `main` under the current project rule. Use `https://dev.myfitdesk.app` for dev and `https://www.myfitdesk.app` for production verification.

Evidence: [production audit](./prod-loading-audit-2026-10-06.md) and [sanitized measurements](./prod-loading-measurements-2026-10-06.json).
