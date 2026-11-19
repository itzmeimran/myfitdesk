# MyFitDesk compared with the Easy Gym brochure

Audit date: 12 November 2026 (IST).

## Scope and result

Compared the supplied 21-page `Easy-gym-management-Brochure.pdf` with this repository on `dev`, base commit `bcf4c05bae6fc8b1fe54bedf5f20d0974e7b5db2`.

MyFitDesk already implements the core gym administration features. Its larger gaps are session-based services, member progress and training plans, retention workflows, and staff performance tools. Build on the existing modules rather than rebuilding memberships, payments, CRM, inventory or Smart Access.

This is a source audit with two focused local test suites. **Implemented** means a connected code path was found; it does not certify a deployed or fully working customer journey. **Partial** means the foundation exists but does not match the complete brochure workflow. **Not found** means no supporting workflow was found in the inspected routes, features, generated database types and migration searches. It is not proof about a separate repository or uninspected external service.

No live database, authenticated UI, external provider or door hardware was tested. The Android app's own repository and Platform Admin repository were outside scope. Existing local changes in `src/features/whatsapp/mobile-data.ts`, `supabase/.temp/cli-latest` and the relay diagnostic build were left untouched. Brochure statements are vendor claims, not independently verified capabilities or measured business outcomes.

## Feature comparison

Paths below are relative to the repository root. The page column refers to the supplied brochure.

| Feature | Pages | MyFitDesk status | Evidence and practical difference |
| --- | --- | --- | --- |
| Member profiles, photos, member IDs and search | 5 | Implemented | `src/features/members/`, `src/core/db/database.types.ts`: member codes, contact details, gender, photos/ID uploads, filters, history and archive/restore. |
| Extended member information | 5 | Partial | Member schema lacks DOB, guardian, occupation, dietary preference and dependent-payer relationships. Add only fields tied to an actual workflow. |
| Membership packages and concurrent service groups | 7 | Implemented | `src/features/plans/`, `src/features/subscriptions/`; `EnrolledClassesSection.tsx` groups concurrent memberships. These are membership groups, not scheduled classes. |
| Renewal, plan changes, date edits and cancellation | 1, 5, 7 | Implemented | `src/features/subscriptions/actions.ts`, `sell-membership-core.ts`, `renewal-placement.ts`. Existing renewal-placement tests passed. |
| Freeze and unfreeze | 5 | Implemented | `src/features/subscriptions/actions.ts`; unfreezing returns paused days. An optional freeze-fee workflow was not found. |
| Transfer a member between branches | 5 | Implemented | `src/features/members/actions.ts: transferMemberToBranch`; preserves historical branch accounting. |
| Transfer a purchased membership to another person | 5 | Not found | A branch transfer does not establish person-to-person membership transfer. |
| Payments, refunds, voids, receipts and pending balances | 7 | Implemented | `src/features/payments/`; dues include unpaid/part-paid memberships that have no pending payment row. Existing dues tests passed. |
| Instalments and mixed payment modes | 7 | Partial | Multiple payments can fund one membership, with outstanding balance tracking. One checkout allocating cash/card/UPI together and a dated instalment schedule were not found. |
| Payment links and online settlement | 1, 7 | Partial | `src/features/payment-gateway/actions.ts`, providers and settlement/webhook code exist. A member-facing self-service package-selection and renewal journey was not found. Live gateway readiness was not checked. |
| GST and negotiated membership prices | 7 | Implemented | Plan GST controls, agreed/list price snapshots and override fields exist. |
| Staff discount limits and configurable price permissions | 7, 12 | Not found | Fixed owner/staff/trainer roles and price overrides are not a configurable per-employee discount ceiling or approval workflow. |
| Family/company payer and dependent billing | 6, 7 | Not found | No payer account linked to separately entitled member profiles was found. |
| Membership expiry WhatsApp reminders | 1, 3 | Implemented | `src/features/whatsapp/expiry-reminders.ts`, queue and reminder cron; configurable lead days, expiry/day-after messages, renewal suppression, opt-out and credit checks. |
| Reminder tracking and manual contact | 2, 3 | Partial | Expiry Watch is implemented, but current labels can overstate sending evidence; see finding F1. Richer tracking RPC actions exist but the current web page loads the simpler board. |
| Lead capture, pipeline, assignment, trial stage and follow-up history | 4 | Implemented | `src/features/leads/`: source, interested plan/service, staff assignment, follow-up dates, activity history, conversion and lost reasons. Trial stage is not a scheduled trial-booking module. |
| Automatic ad/website lead ingestion | 4 | Not found | Instagram/Facebook/website source labels are manual metadata. No connected Meta lead-ad, Google lead or public gym-enquiry ingestion endpoint was found. |
| Lead temperature, escalations and sales targets | 4, 10, 14 | Partial | Stages, due follow-ups and assigned staff exist. Dedicated hot/warm/cold scoring, response deadlines, reassignment/escalation and targets were not found. |
| Revenue opportunities for today/next 7/20 days | 2 | Partial | Dashboard expiry lists, revenue, pending balances, lead counts and reports exist. A dated action queue combining renewal amounts, lead estimates, ownership and outcomes was not found. |
| POS, multi-item sales, invoices, stock and returns | 9 | Implemented | `src/features/inventory/`, migrations 0109-0111: cart pricing, taxes, invoices, batches/allocations and linked returns. |
| Service POS, product variations and barcode billing | 9 | Partial | Current cart checks sellable stock quantities. A complete untracked-service catalogue, variation matrix and barcode checkout were not found. |
| Locker inventory and rentals | 9 | Not found | No locker allocation, rental period, availability or dues workflow found. |
| Expenses, recurring costs and reports | 3, 9, 13 | Implemented | `src/features/expenses/`, recurring-expenses cron, financial reports and report PDF. Salary expense entries exist. |
| Advanced report customisation and Tally integration | 13 | Partial | Many built-in reports exist; an owner-configurable report builder or accounting connector was not found. Hidden finance exports follow the existing product instruction and are not a defect. |
| Staff access, branches and attendance | 10, 12, 19 | Implemented | Staff management, fixed roles, branches and staff biometric attendance/calendar code exist. Configurable role builder and franchise white-labelling were not found. |
| Trainer commissions, payroll and leave | 10 | Not found | Trainer assignment and salary expenses do not calculate delivered-session commission, payslips, advances, deductions or leave. |
| PT/group-class calendar, booking and session balances | 3, 7, 10, 16 | Not found | No appointment, capacity, conflict, session consumption or session-completion ledger was found. Membership groups and trainer assignment are foundations only. |
| Session completion verified by member OTP | 10, 16 | Not found | Existing authentication OTPs serve a different purpose. No session-to-confirmation-to-commission workflow found. |
| Workout plans and exercise library | 8 | Not found | No exercise masters, sets/reps, templates, assignments or workout logs found. |
| Diet plans and nutrition library | 8 | Not found | No food masters, nutrition amounts, diet templates or assignments found. |
| Body measurements, progress and branded progress PDF | 6, 8 | Not found | No longitudinal measurement model or member progress report found. |
| Biometric enrollment and device attendance | 1, 11 | Implemented, hardware-dependent | `src/features/smart-access/`, relay and SQL command queue; face/fingerprint/card paths and member/staff calendars. Enrollment options do not establish every device/firmware combination is compatible. |
| Membership dates controlling device access | 1 | Implemented, acceptance incomplete | Membership-window reconciliation and validity updates exist, including frozen membership handling. See current acceptance caveats under F4. |
| Clone biometrics across devices/floors | 1 | Not found | Per-device identities/enrollment exist; automatic credential replication was not established. Do not promise it from multi-device support alone. |
| QR/manual check-in and gym attendance heatmaps | 11 | Not found | Biometric punches and member calendars exist. A reception check-in station, manual attendance workflow and aggregate heatmaps were not found. Punch types include check-in/out/unknown, which does not prove a reliable physical exit setup. |
| WhatsApp broadcasts and scheduled campaigns | 3, 12 | Implemented | `src/features/communications/`, WhatsApp queue/campaign cron and template/credit controls. SMS code also exists; external delivery was not tested. |
| Birthday and missed-attendance automations | 3, 10, 14 | Not found in execution paths | Advertised in landing-page examples, but no supporting member DOB field or scheduled birthday/absence automation was found. See F2. |
| Two-way gym WhatsApp AI receptionist | 8, 20 | Partial foundation only | Tenant webhook parser stores inbound metadata, without message bodies. Managed-number inbox ingestion is a Platform Admin path. Neither is an implemented gym AI agent or a member plan lookup service. |
| Custom forms, admission waivers and e-signatures | 6 | Not found | No form builder or linked signed-document workflow found. |
| Loyalty, rewards and wallet | 5, 7, 9 | Not found | WhatsApp credit balances are messaging credits, not member wallet/reward balances. |
| Sports academy, tournaments and ground booking | 11 | Not found | No sports/facility scheduling module found. |
| Gym websites, public package catalogue and franchise branding | 12, 19 | Not found | MyFitDesk's own marketing site is not a per-gym public website. Branch support does not establish a franchise platform. |
| Migration and simple mobile workspace | 15, 16 | Partial | Member CSV import/export and mobile API routes exist. Complete competitor-data migration, a dedicated reception Easy Mode, and Android screen parity were not established. |
| General automation builder and AI developer | 14, 18 | Not found | Existing scheduled/event-driven jobs are specific workflows; no user-defined trigger/condition/action builder or in-app developer agent was found. |

## Findings to address before adding large modules

### F1. Expiry Watch can report a reminder as sent without sending evidence

Evidence:

- `src/features/expiry-watch/components/ExpiryMemberRow.tsx`: `send()` opens a WhatsApp URL, immediately sets `sentNow`, and calls `markExpiryReminderSent`. It displays **Reminder sent**. The person can close WhatsApp without sending.
- `src/features/expiry-watch/board.ts`: queued and processing WhatsApp rows count toward `sentToday`, alongside sent/delivered/read.
- `src/app/dashboard/expiry-watch/page.tsx` uses this board and row. The separate `SendReminderButton.tsx` already distinguishes acceptance from sending, but that does not fix this page.

Recommendation: keep the simple page. Label manual chat opening as **Opened WhatsApp**, allow an explicit manual confirmation if desired, and distinguish **Queued**, **Sent**, **Delivered** and **Failed** using available evidence. Do not enable extra automatic sends as part of this correction. This matters before any staff follow-up or recovered-revenue metric uses reminder status.

### F2. Landing-page automation examples exceed implemented behaviour

Evidence: `WHATSAPP_RULES` in `src/features/marketing/content.ts` includes missed workouts and birthday messages. `WhatsAppSection.tsx` presents them under **Messages that send themselves** and says they are sent automatically. Searches of member fields and automation execution paths found neither feature. `src/features/whatsapp/overview-logic.ts` also explicitly notes birthday wishes do not exist.

Recommendation: align examples with implemented expiry, payment, welcome and invoice workflows. Treat birthday and absence automation as future work until capture, consent, scheduling, exclusions and delivery are connected. A scripted member reply or booking preview is not a working inbound/booking flow.

### F3. Lead board silently stops at 500 leads

Evidence: `listLeads()` in `src/features/leads/queries.ts` ends with `.limit(500)`. The Leads page passes those rows to `summarizeLeads()`. Older leads and their outstanding follow-ups can therefore disappear from that board and its summary when a branch exceeds the cap.

Recommendation: server pagination and filters, with independent scoped aggregate counts. Include an older overdue lead in verification. Do this before buying ad-lead ingestion or importing large lead lists.

### F4. Smart Access documentation does not constitute complete hardware acceptance

The repository has substantial access-control implementation, not merely an integration placeholder. However, the acceptance checklist records an expiry-day contradiction and unfinished boundary, clock, power/restart and credential checks. Historical archive/removal blockers must be reconciled against later 0155/0160 changes rather than reported as a newly reproduced current defect. AGENTS.md contains later deployment information than several older sections of SMART-ACCESS.md.

Recommendation: reconcile the checklist against the exact current device, firmware, relay and environment. Record commanded dates, acknowledgment, terminal verification and physical door result separately. Do not advertise unrestricted hardware support, credential copying or proven midnight/offline door behaviour from code alone. No hardware or production defect was reproduced in this audit.

### F5. An email helper is not active receipt delivery

`src/features/payments/receipt-email.ts` exists, but `receipt-delivery.ts` explicitly uses WhatsApp only by product decision; no active call to `sendPaymentReceiptEmail()` was found. Keep this as intentional scope unless the owner chooses to add email delivery. Do not list automatic member receipt email as already working.

## Recommended build order

| Order | Work | Smallest useful delivery | Reason |
| --- | --- | --- | --- |
| 0 | Correct existing promises and reporting | F1 reminder evidence, F2 landing-page copy, F3 complete lead visibility; reconcile Smart Access acceptance | Improves trust and protects existing workflows before new features depend on them. |
| 1 | Daily follow-up and renewal opportunity queue | Reuse Expiry Watch, dues and leads; show member, amount, responsible staff, next action and outcome, with today/7-day views | Makes existing features easier to use and their value easier to demonstrate. Separate known outstanding dues from estimated future renewal value; avoid double counting. |
| 2 | PT/session packages and completion tracking | Package with session allowance and validity, trainer, appointment, completed/cancelled/no-show status, remaining balance and audit history | Adds a service that can also support the planned physiotherapy workflow. Model sessions separately from gym door punches. |
| 3 | Member progress | Weight and basic measurements over time, trainer notes, chart and branded PDF | Gives trainers and members a visible outcome without requiring a full content library. |
| 4 | Simple workout and diet assignments | Owner/trainer-created templates and assignments, shareable plan; extend content only as demand is confirmed | Provides core training value without trying to copy hundreds of preloaded exercises and foods immediately. |
| 5 | Retention automation | Reliable absence detection, optional DOB capture/birthday wishes, explicit opt-ins and delivery history | Adds new automation after data quality and workflow foundations exist. Absence rules must exclude frozen, expired, inactive and untracked periods. |
| 6 | Demand-led modules | Discount approval, trainer commissions, lockers, family billing or ad leads | Choose from actual paying-customer demand; each introduces independent operational rules. |

For session packages, start with staff-assisted check-in and audited completion. A patient/member may not use a smartphone. Member confirmation or OTP should be an optional verification method with a visible, reasoned exception; do not call it fraud-proof. Keep payment completion and session completion distinct.

Delay full payroll, sports academies, franchise white-labelling, a general automation builder, and AI receptionist/developer work until repeated customer demand justifies their scope. A WhatsApp agent needs reliable tenant/member identity, message-body handling and permission-checked retrieval before it can disclose personal plans or perform renewals.

## Implementation boundaries for subsequent work

- Reuse existing member/subscription/payment/lead records and shared controls. Membership groups are not appointment schedules.
- Enforce the shared expired-subscription write guard on every mutation, including mobile and bulk variants; preserve tenant/branch isolation server-side.
- Keep IST calendar logic and UTC timestamp storage. Use integer minor currency units and label expected revenue as an estimate.
- Keep WhatsApp consent, existing automation switches and credit rules authoritative. Do not infer delivery from opening a chat or adding a queue row.
- Preserve the deliberate finance export restrictions. Avoid adding missing brochure exports as an automatic parity change.
- New database work needs a fresh serial after inspecting migrations and apply scripts. Historical migration files remain frozen.
- Confirm application/deployment per environment. This audit did not establish what is currently deployed on dev or production.

## Validation performed

- Traced pages to feature actions/queries and inspected generated schema types, migration evidence, webhook paths, scheduling paths, report catalogue and Smart Access acceptance records.
- `npm run test:renewal`: **27/27 passed**.
- `npm run test:membership-dues`: **9/9 passed**.
- No new tests or application changes were made. These focused tests verify renewal placement and dues calculations only; they do not validate other feature rows, live delivery, UI behaviour or hardware.
- Audit output only; no commit, push, deployment, database write or message send.
