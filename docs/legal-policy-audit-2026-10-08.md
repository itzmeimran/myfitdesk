# MyFitDesk policy audit — 8 October 2026

## Scope and outcome

Reviewed the current web application, its mobile-facing API, relevant schema migrations and the existing public Terms, Privacy Policy and Data Deletion pages. Read the shared admin gym-deletion migration and Android signup's policy links for consistency. This is an audit of product behavior and disclosures, not a certification of legal compliance or a full security audit. No live customer records were queried and no remote settings, database records or deployments were changed.

The public pages previously shared a 13 September 2026 date. Updated all three in the working tree to 8 October 2026, retaining their public, signed-out routes and existing page design. Android signup already links to the same web Terms and Privacy Policy, so publication of these pages will update those linked documents too. Native device permissions and local mobile storage were not fully audited; check those separately before making app-store disclosures.

The user confirmed the business name as **MyFitDesk** and designated `support@myfitdesk.app` for grievances. The user also confirmed that MyFitDesk has no registered address. The public policies use the confirmed business name and email contact without inserting a postal address or claiming business registration. Mailbox monitoring and request-handling arrangements are operational follow-ups.

## Corrections and application evidence

| Area | Earlier gap or inaccurate statement | Revised disclosure and evidence |
| --- | --- | --- |
| Current product | General gym management only | Branches, roles, leads and follow-ups, freezes, inventory, recurring expenses, tax settings and reports. See `src/app/dashboard/nav-items.ts`, member/lead/expense features and migrations 0058, 0068, 0080. |
| AutoPay | No recurring billing terms | Optional Razorpay mandate; disclosed first date, amount and cadence; provider-confirmed cancellation; paid access retained; new authorisation on renewal-price changes. See `src/features/billing/components/AutoPayPanel.tsx`, `src/app/dashboard/billing/autopay-actions.ts`, `src/features/billing/repricing.ts`, migrations 0095–0097. |
| Payment providers | Only Razorpay mentioned | Platform and credit purchases use MyFitDesk's Razorpay account; connected gym payments can use Razorpay or PhonePe. See `src/features/payment-gateway/components/PaymentGatewaySettingsCard.tsx` and both providers. |
| Gym refunds | Responsibility unclear | A recorded refund does not execute a provider cash refund. See `src/features/payments/actions.ts:refundPayment`. No new blanket subscription-refund or credit-expiry rule was invented. |
| WhatsApp sending | Only a gym's own connected number | Own-number and managed-number sending, scheduled campaigns, member/lead communications, owner alerts, sign-in codes and receipts. See sender resolution, campaign scheduler, owner-notifications and auth API. |
| Credit refunds | Credits described as never refundable | Attempt-time deductions and eligible credits returned for terminal failure/skips without delivery evidence; distinguish credit returns from cash refunds. See queue dispatch and migration 0099. |
| Incoming WhatsApp | All reply text claimed not to be stored | Own-number parser stores metadata; the managed platform inbox can store text and profile names. See `src/features/whatsapp/server/webhook.ts`, `src/app/api/webhooks/whatsapp/platform-inbox.ts`. |
| Data categories | Incomplete uploads and business records | Optional ID image/PDF, supplier and expense receipts, lead notes/activity, message content/parameters, credit ledger, AutoPay and audit records. See storage modules, migrations 0058/0068/0080 and messaging features. Removed unsupported attendance wording. |
| Infrastructure | Cookies, admin access and transfer locations missing | Authentication/workspace cookies, reminder storage, saved preferences, performance monitoring, authorised platform access and provider processing locations. See server client, workspace action, credit-reminder component and API monitor. No India-only residency claim. |
| Member/staff removal | Erasure could be confused with deactivation | Member archive retains history and uploads; staff deletion deactivates gym access. See `src/features/members/actions.ts:deleteMember`, settings account actions and recovery page. |
| Gym deletion | Email-only, unconditional deletion within 30 days | Password-confirmed owner request, immediate restriction, normally seven-day recovery, admin-selected three-to-seven-day deadlines, provider-confirmed AutoPay cancellation prerequisite and cleanup after the deadline. See account actions/recovery and `../AdminMyFitdesk/supabase/migrations/1027_gym_deletion_lifecycle.sql`. Email handling is described as a target, not verified automatic erasure. |

## Follow-ups before publication and operational commitments

1. **Contact operations:** the operator name and grievance email are confirmed, and the absence of a registered address is recorded above. Keep the designated support mailbox monitored and arrange responsibility for privacy/grievance requests. Do not invent a postal address, legal entity form or named grievance officer.
2. **Individual erasure:** the member archive function deliberately preserves personal information and files. Establish a verified support process for member/lead erasure, personal account deletion and managed-inbox removal, including financial/audit dependencies and users belonging to multiple gyms. The pages now explain the limitation; they do not create an erasure feature.
3. **Consent and stopping messages:** sending paths use `whatsapp_opt_out`; the member edit form currently hides that control, and the own-number inbound parser does not interpret STOP text. There is no affirmative consent-history evidence in the reviewed paths. Make it practical for owners/support to record opt-outs across all sending paths, including scheduled campaigns and leads, and retain evidence of permission. Do not describe consent capture or automatic STOP handling as already implemented.
4. **Retention and backups:** confirm actual database regions, provider agreements, log/inbox retention, backup schedules, restore handling for previously deleted data, and which billing records survive gym cleanup. The shared lifecycle can purge gym-linked tables broadly; generic legal-retention wording is not proof that required invoice copies are preserved. Public text intentionally avoids an invented retention period or complete backup-erasure guarantee.
5. **Changes and acceptance:** signup validates a checked acceptance field, but the reviewed action does not persist the accepted document version or time. Keep evidence of initial/revised acceptance where needed and arrange an owner notice for these material policy changes. Updating the page alone does not notify existing customers.
6. **Commercial/legal review:** confirm the subscription and unused-credit cash-refund policy, grievance response commitments and applicable retention duties. The existing three-month liability cap and Indian governing-law choice were preserved for review. Review children/guardian handling and processor/customer contractual arrangements with appropriate legal advice.
7. **Release scope:** the user authorised delivery to MyFitDesk `dev`. The policy pages and this audit are included in that delivery; production publication is outside this request. Check `https://dev.myfitdesk.app/terms`, `/privacy` and `/data-deletion` after the dev deployment completes, and verify the mobile links for the intended environment.

## External checks

- [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy), checked 8 October 2026: recipient permission, respecting opt-outs and template requirements. The page displays a 23 September 2026 update. These are provider requirements, not evidence that every app workflow enforces them.
- [Razorpay cancellation documentation](https://razorpay.com/docs/payments/subscriptions/pause-resume-cancel/): immediate and end-of-cycle cancellation. Application behavior was checked against local cancellation code.
- [MeitY DPDP Rules, 2025 Gazette](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf) and [Act commencement notification](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf): staged commencement. The revised policy qualifies statutory rights by applicable provisions taking effect; it does not claim the entire regime is already effective or compliance-certified.

## Validation

- Focused TypeScript check of all legal pages, their shared shell and brand component passed using a temporary configuration; no full build or regression suite was run.
- ESLint passed for all four changed TSX files.
- Local Next.js 16.3.4 preview returned HTTP 200 without authentication for `/terms`, `/privacy` and `/data-deletion`. Verified each title, the 8 October 2026 date and all three footer policy links.
- `git diff --check` passed. Existing unrelated local documentation and SQL were left untouched.
- In-app browser preview could not attach after two attempts. No successful visual inspection is claimed; existing layout/style classes were retained.
- Dependencies were restored from the existing lockfile with `npm ci --ignore-scripts --no-audit --no-fund`; no package or lockfile changes were made. The temporary preview server was stopped after verification.
