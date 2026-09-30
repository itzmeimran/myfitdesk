# Staff payment visibility and false dues — implementation handoff

**Status:** Confirmed product and data-correctness gap; not yet implemented
**Prepared:** 2026-09-29
**Priority:** High — the current UI can tell staff that a fully paid member still owes money

## Outcome to deliver

Staff should be able to see the complete payment and receipt history for every member in their assigned branch, regardless of which owner or staff member recorded the payment. Staff should also see the member's true paid amount and true outstanding balance.

Keep the following owner-only:

- organization-wide and cross-branch financial reporting;
- revenue summaries, exports, refunds and financial administration;
- confirming or rejecting pending payments;
- modifying settled payments or other protected financial records.

Trainers must continue to have no payment or receipt access.

## Confirmed current behaviour

Migration `0025_financial_access.sql` deliberately changed staff payment reads to an "own till" model:

- owner: every payment in the organization/allowed branches;
- staff: only rows whose `recorded_by` equals the signed-in user;
- trainer: no payment rows.

The active `payments_select` policy is the cause:

```sql
and (
  app.is_owner(organization_id)
  or recorded_by = (select auth.uid())
)
```

Changing a team member from trainer to staff only changes `staff_memberships.role` and branch assignment. It does not, and should not, rewrite historical `payments.recorded_by` values. Consequently, a newly promoted staff account cannot see existing receipts recorded by the owner or another staff member.

## Confirmed correctness bug

The member-detail page loads payment rows through `listPaymentsForMember()`. For staff, RLS makes that array incomplete. The page then incorrectly treats the incomplete array as the member's full financial history:

- `src/app/dashboard/members/[memberId]/page.tsx`, around lines 227–236, calculates `amountPaidForCurrentTermMinor` and `balanceDueForCurrentTermMinor` by summing the RLS-filtered `payments` array.
- The false balance is rendered as the header's `"... due"` badge and `"Amount paid (partial)"` card.
- The same mistake is repeated around lines 308–316 when calculating each receipt entry's `balanceDueMinor`.
- If the owner or a different staff member recorded the successful payment, the viewing staff member can therefore see `₹0 paid`, a partial-payment label, or a due balance even when the membership is fully paid.

This is not merely misleading copy. It can cause a duplicate collection attempt.

There is already an authoritative aggregate path: `getMemberPaymentContext()` calls the `subscription_paid_minor` RPC for each relevant subscription and exposes `outstandingMinor` on `currentTerm` and `terms`. Migration `0093_subscription_paid_minor_role_gate.sql` intentionally allows owner/staff to obtain that true subscription aggregate even when their row-level receipt view is narrower. The member page currently loads this context but does not use it for its header and receipt balance calculations.

## Product decision

Replace the own-till read model with this role matrix:

| Capability | Owner | Staff | Trainer |
| --- | --- | --- | --- |
| Read member receipts | All organization branches | All receipts in assigned branch | No |
| Record a payment | Yes | Yes, assigned branch | No |
| Confirm/reject pending payment | Yes | No | No |
| Refund or alter a payment | Yes | No | No |
| See branch/org revenue reports and totals | Yes | No | No |
| See another branch's receipts | Yes | No | No |

This deliberately accepts that a staff member who can read every receipt amount in a branch could manually infer branch takings. It is not technically possible to provide complete itemized receipt amounts while guaranteeing that the same person cannot total them. The product decision prioritizes correct member servicing and shift continuity over hiding branch revenue from trusted front-desk staff. Reports, exports, cross-branch data and mutating financial actions remain owner-only.

## Required implementation

### 1. Add a new migration; do not edit migration 0025

Create a migration after the current latest migration that replaces only `payments_select`. Use the established organization and branch helpers and require owner-or-staff:

```sql
drop policy if exists payments_select on public.payments;

create policy payments_select
on public.payments
for select
to authenticated
using (
  organization_id = any (app.current_user_org_ids())
  and branch_id = any (app.current_user_branch_ids())
  and app.is_owner_or_staff(organization_id)
);
```

This is equivalent to the branch-scoped owner/staff read policy previously used in migration `0005_trainer_role_and_gym_profile.sql`, while preserving the later write restrictions.

Do **not** widen or replace these policies:

- `payments_insert`: staff must still insert payments only as themselves; `recorded_by` remains `auth.uid()`.
- `payments_confirm_owner`: updates stay owner-only.
- payment immutability triggers from migration `0042`.
- refund actions and their explicit owner checks.

Follow the repository's migration rollout convention: add the migration, an apply artifact if required for the live project, and a verification script that impersonates real authenticated roles under RLS. Do not reuse or overwrite the currently unrelated `0093` apply files in the working tree.

### 2. Make due calculations authoritative and independent of receipt visibility

Even after broadening staff reads, the UI must not calculate a debt from whichever receipt rows happen to be visible. Permissions may change again, queries can fail, and bounded lists must never become accounting truth.

In `src/app/dashboard/members/[memberId]/page.tsx`:

- Match `currentSub.id` to `paymentContext.currentTerm` or the corresponding entry in `paymentContext.terms`.
- Treat that term's `outstandingMinor` as the authoritative balance.
- Derive the paid amount from the authoritative subscription data rather than the `payments` list when displaying the membership summary.
- Build a map of authoritative outstanding amounts by subscription ID and use it for each `PaymentHistoryEntry.balanceDueMinor`.
- If the aggregate is unavailable (`null`), render the amount as unavailable/unknown or omit the due badge. Never fall back to `₹0 paid` or the full agreed price as due.

The history list can still use payment rows for receipt documents, dates, methods and invoice numbers. It must not use the visible row set as the accounting ledger for a subscription balance.

### 3. Update staff-facing copy

Remove language that describes the old own-till model:

- `src/app/dashboard/payments/page.tsx`: `"Payments you recorded. Branch totals are visible to the gym owner."`
- `src/app/dashboard/members/[memberId]/page.tsx`: `"Showing payments you recorded. Ask an owner for this member's full history."`
- The member-detail empty state `"No payments recorded yet"` should remain only when the complete branch-scoped query genuinely returns no rows.

Suggested replacement on the Payments page:

> Payments for your assigned branch. Financial summaries and reports are available to the gym owner.

Do not add revenue totals to staff views. The existing `canSeeFinancialReports(ctx.role)` gate should remain owner-only.

### 4. Update stale code comments and documentation

At minimum, review and update references to staff seeing only their own till in:

- `src/core/auth/permissions.ts`
- `src/features/payments/queries.ts`
- `src/app/dashboard/payments/page.tsx`
- `src/app/dashboard/members/[memberId]/page.tsx`
- `src/features/payments/record-payment-core.ts`
- `src/features/notifications/visibility.ts`
- `supabase/migrations/0071_notifications_select_narrowing.sql` comments should remain historical; do not rewrite an already-applied migration, but ensure new migration comments explain that the product decision supersedes the old receipt-read rule.

Before changing Next.js code, follow the repository `AGENTS.md`: read the relevant Next.js 16.3.4 guide under `node_modules/next/dist/docs/` rather than relying on older framework conventions.

## Payment notifications decision

`notifications_select` and `canSeeNotification()` currently show staff only payment notifications they created, matching the old own-till rule. This does not cause the false balance, and it is not necessary to change it to deliver complete receipt history.

Recommended scope for this change: leave the activity feed as-is unless the product owner explicitly wants branch-wide payment activity notifications. Receipt/history access and notification noise are separate product decisions. If notification visibility is widened later, update both database RLS (`0071`'s successor migration) and `src/features/notifications/visibility.ts` together so PostgREST, Realtime toasts and rendered feeds agree.

## Role-change behaviour after the fix

- Trainer → staff: on the next server request, the account should immediately see historical receipts for its assigned branch. No payment backfill is needed.
- Staff → trainer: payment and receipt access should disappear immediately through RLS.
- Staff moved to another branch: old-branch receipts should disappear and new-branch historical receipts should become visible.
- `payments.recorded_by` must continue to identify the person who actually recorded the payment; role or branch changes must never rewrite it.

## Acceptance criteria

### Data correctness

1. Staff B opens a member whose membership was fully paid in a succeeded payment recorded by Staff A. The page shows the full amount paid, no due badge, and the existing receipt.
2. The same result holds when the payment was recorded by the owner or settled by a gateway with a nullable/non-staff recorder.
3. A genuinely partially paid membership shows the exact amount paid and exact remaining balance to owner and staff.
4. If the authoritative aggregate RPC fails, the UI does not claim that the member owes the full plan price.
5. Receipt-level `Balance due` values use the full subscription aggregate, not only the viewer's visible payment subset.

### RLS and role boundaries

1. Owner can select payments across all organization branches.
2. Staff A can select a payment recorded by Staff B in Staff A's assigned branch.
3. Staff cannot select any payment from another branch in the same organization.
4. Staff cannot select payments from another organization.
5. Trainer receives zero payment rows, including by direct PostgREST access.
6. Staff inserts must still have `recorded_by = auth.uid()`.
7. Staff still cannot update, confirm, reject or refund a payment.
8. A trainer switched to staff sees pre-existing branch receipts without rewriting historical rows.

### UI

1. Member payment history is complete for owner and assigned-branch staff.
2. Payments page shows branch receipts to staff but no collected/pending/average revenue summary cards.
3. Member lifetime value and product-purchase financial summaries remain owner-only unless separately approved.
4. Staff-facing copy no longer says `"payments you recorded"` or asks the owner for the full member history.
5. Trainer payment navigation/direct-route denial remains unchanged.

## Verification plan

Add focused tests for the authoritative balance derivation and, if practical, extract it into a small pure helper so the following cases are deterministic:

- fully paid by another staff member;
- partial payments recorded by multiple people;
- refunded payment excluded by `subscription_paid_minor`;
- aggregate unavailable;
- current term and historical term balances.

For database verification, use the repository's established authenticated-role impersonation pattern (`set local role authenticated` plus `request.jwt.claim.sub`) and seed at least:

- one owner;
- two staff in the same branch;
- one staff in another branch;
- one trainer;
- succeeded and pending payments recorded by different actors.

Then run, at minimum:

```text
npm run typecheck
npm run lint
npm run test:payment-flow
npm run test:overview-alerts
npm run build
```

Run the full test suite if the notification policy or shared permission helpers change.

## Important repository state

At handoff creation time, the worktree already contained unrelated modifications and untracked files involving R2 storage, WhatsApp automation, `package.json`, and `supabase/apply/0093_*`. Preserve those changes and do not fold them into this task accidentally.

## Definition of done

This task is complete only when the due amount is derived from authoritative subscription-wide payment data, assigned-branch staff can read all historical receipts in their branch under database RLS, trainers and other branches remain blocked, owner-only financial actions/reports stay protected, misleading own-till copy is removed, and the role/RLS test matrix passes.
