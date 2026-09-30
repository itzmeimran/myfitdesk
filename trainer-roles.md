# Trainer role — permissions audit

Audited 2026-09-28 against the live codebase (migrations + `src/`), not against CLAUDE.md's
description of intent alone. Every claim below is traced to a specific policy or file; line
numbers are as of this session's read.

## Fix tracker

Statuses updated live as fixes land. "Done" means the code change is made and typechecks; a
migration is additionally marked applied only once it has actually run against the live project
(see each item's own note — this session had no Supabase egress unless stated otherwise).

| # | Fix | Status |
|---|---|---|
| 1 | `subscription_paid_minor()` RPC — add `is_owner_or_staff` check (migration `0093`) | **Done** — applied to live project, verified: trainer now gets 0, owner still gets the real sum (impersonated both) |
| 2 | Gate payment UI on member-detail page behind `canHandlePayments` | **Done** — payment-context fetch skipped for trainer (which also hides "Record payment"), "Amount paid"/"due" badges now gated. `tsc`/`eslint` clean |
| 3 | Fix mobile "New Payment" tab shown to trainer | **Done** — `role` is now a required prop on `AddPaymentGlobalSheet`, which refuses to render for trainer; all 3 call sites (Overview, mobile bottom-tab bar, Payments page) now pass it, and the bottom-tab grid drops to 4 columns for trainer instead of leaving an empty slot. `tsc`/`eslint` clean |
| 4 | Gate "Payments" nav entry + page for trainer | **Done** — nav entry now `roles: ["owner","staff"]`; page shows a plain "no access" message for a trainer navigating directly, before running any queries. `tsc`/`eslint` clean |
| 5 | Gate "Add member" button + redirect `/dashboard/members/new` for trainer | **Done** — "Add member"/"Import members" now both wrapped in the page's existing `canManageMembers` flag; `/dashboard/members/new` shows an "Owner or staff only" empty state for trainer instead of the form. `tsc`/`eslint` clean |
| 6 | Defense-in-depth trainer checks in `payments/actions.ts` / `sell-with-payment-actions.ts` | **Done** — `recordMemberPayment` now checks `canHandlePayments`, `sellMembershipWithPayment` now checks `role === "trainer"`. (`confirmPayment`/`cancelPendingPayment`/`refundPayment`/`getRefundImpact` already had owner-only checks that implicitly excluded trainer — audit doc's finding was really scoped to these two functions.) `tsc`/`eslint` clean |
| 7 | (Optional) Redirect trainer away from `/dashboard/expiry-watch` | **Done** — trainer now gets an "Owner or staff only" empty state instead of the page's normal content. `tsc`/`eslint` clean |

**All 7 fixes are code-complete.** `tsc --noEmit` and `eslint` are clean on every file touched
(checked per-file — a whole-repo `eslint .` run surfaces ~1200 pre-existing errors across the
codebase and an unrelated `.worktrees/` directory, none of it introduced by this work; the one
error inside a touched file, `AddPaymentGlobalSheet.tsx:102`, was confirmed pre-existing on `main`
via `git stash` before this session started).

**Verification depth differs by fix:**
- **Fix 1** (the actual data leak) was verified directly against the **live production database**
  — applied via migration `0093`, then confirmed by impersonating a real trainer (now gets `0`
  instead of the real ₹2,500 sum) and a real owner (still gets the real sum) on an actual
  organization's data.
- **Fixes 2–7** are UI/route-gating changes, verified by `tsc`/`eslint` and by reading the exact
  code path each one changes, but **not yet clicked through in a signed-in browser as a real
  trainer**. Recommended next step: sign in as a trainer (or a temporary trainer test account) and
  confirm — no "Record payment" button or amount-paid figures on a member's profile, no "Payments"
  or "Add member" in the nav/on the Members list, the mobile bottom bar shows 4 tabs not 5, and
  `/dashboard/payments`, `/dashboard/members/new`, `/dashboard/expiry-watch` all show a plain
  restricted message when opened directly by URL.

The stated design intent (CLAUDE.md, migration `0005`, `0025`, and the Roles screen's own copy in
[staff/page.tsx](src/app/dashboard/staff/page.tsx:101)) is unambiguous:

> **Trainer** — "Sees members on their branch. No payment access." Branch-scoped read access to
> members/subscriptions. No write access. No payment access whatsoever.

The audit below confirms most of that intent is correctly enforced, but finds **one real
information-disclosure bug** (a SECURITY DEFINER function that bypasses the RLS policy written
specifically to keep payment data away from trainers) and several **UI inconsistencies** where a
trainer is shown a control that will fail server-side, or a nav link to a page that RLS already
empties out — both symptoms of the same thing: gating that was applied to *some* call sites for a
feature but not every call site.

---

## 1. What trainer currently has — correctly implemented

| Area | What trainer gets | Enforced by |
|---|---|---|
| Members | Read-only, branch-scoped | RLS `members_update`/`members_insert` require `app.is_owner_or_staff` ([0005](supabase/migrations/0005_trainer_role_and_gym_profile.sql:45)); app-level re-check in every mutating action in [members/actions.ts](src/features/members/actions.ts:199) |
| Subscriptions (memberships) | Read-only, branch-scoped | Same `is_owner_or_staff` gate ([0005](supabase/migrations/0005_trainer_role_and_gym_profile.sql:61)); freeze/unfreeze re-checked in [subscriptions/actions.ts](src/features/subscriptions/actions.ts:128) |
| Payments (the `payments` table) | **None** | `payments_select` RLS ([20260930125138](supabase/migrations/20260930125138_staff_branch_payment_receipt_visibility.sql)) — owner/staff see allowed-branch receipts; trainer sees/writes nothing |
| Financial Reports | None | `canSeeFinancialReports()` → owner only ([permissions.ts](src/core/auth/permissions.ts:20)); page redirects non-owners |
| Inventory | None | `inventory_products_select`/etc. require `is_owner_or_staff` ([0058](supabase/migrations/0058_inventory_expenses_gst_leads.sql:581)) |
| Expenses | None | `expenses_all_owner` — owner only ([0058](supabase/migrations/0058_inventory_expenses_gst_leads.sql:631)); page redirects non-owners |
| Leads | None | `leads_select` requires `is_owner_or_staff` ([0058](supabase/migrations/0058_inventory_expenses_gst_leads.sql:651)); page degrades to an empty list + no "Add lead" button for trainer, doesn't even run the query |
| WhatsApp / Bulk Communications | None | Owner-only RLS on `whatsapp_integrations`/credits/`bulk_communication_runs` ([0059](supabase/migrations/0059_bulk_communications.sql)) |
| Subscription/Billing | None | Owner-only, `organization_subscriptions`/`platform_payments` have no client write policy at all |
| Activity (audit log) | None | `audit_log_select_owner`; page redirects non-owners |
| Staff directory ("Roles" screen) | Names, roles, branches only — **not** email/phone/username | `org_staff_directory()` RPC returns a minimal column set for non-owners ([staff/page.tsx](src/app/dashboard/staff/page.tsx:31), migration `0052`) |
| Payment-bearing notifications | Cannot read `payment_received`/`payment_refunded` rows, including the realtime toast | `notifications_select` narrowed by `created_by` in migration `0071`; app-side mirror in [notifications/visibility.ts](src/features/notifications/visibility.ts) |
| Expiry Watch (send reminder) | Cannot send | [expiry-watch/actions.ts](src/features/expiry-watch/actions.ts:85) explicit `ctx.role === "trainer"` refusal |

This is a solid majority of the surface area, and the layering (RLS as the real lock, an app-level
check as a friendlier "no" before it) is exactly the pattern this codebase says it wants
(`permissions.ts`'s own doc comment: *"Never rely on this module alone to keep a number secret"*).

---

## 2. Real finding — payment data leaks to trainer through a SECURITY DEFINER function

**This is the one finding in this audit that is an actual violation of "no payment access
whatsoever," not just an inconsistent UI.**

`subscription_paid_minor(p_subscription_id)` (migration
[0043](supabase/migrations/0043_payment_renewal_intent.sql:65)) is `SECURITY DEFINER` and filters
only on org and branch:

```sql
where p.subscription_id = p_subscription_id
  and p.organization_id = any (app.current_user_org_ids())
  and p.branch_id = any (app.current_user_branch_ids())
  and p.status = 'succeeded';
```

It does **not** check `app.is_owner_or_staff()` or `recorded_by`, the way `payments_select` itself
does. Being `SECURITY DEFINER`, it bypasses `payments_select` entirely — any authenticated member
of the org/branch, trainer included, can call it and get back the real sum of succeeded payments
against any subscription on their branch.

That return value flows into [`getMemberPaymentContext()`](src/features/payments/payment-context.ts:126)
as `outstandingMinor`, which is:

- fetched **unconditionally**, for every role, on the member-detail page
  ([members/[memberId]/page.tsx:119](src/app/dashboard/members/[memberId]/page.tsx:119) — no
  `canHandlePayments`/`showFinancials` guard around the call);
- passed straight into `RecordPaymentSheet`'s `context` prop, which **is also rendered
  unconditionally for every role** on the same page
  ([members/[memberId]/page.tsx:423](src/app/dashboard/members/[memberId]/page.tsx:423));
- rendered as literal text inside the form — `"amount outstanding"`, `"amount due"`
  ([RecordPaymentForm.tsx:233,283,340](src/features/payments/components/RecordPaymentForm.tsx:233)).

**Net effect**: a trainer opens any member's profile, clicks "Record payment" (a button they have
no business seeing — see Finding 3 below), and the sheet shows the real, accurate amount already
paid and outstanding on that member's membership — a number computed from `payments` rows they are
explicitly denied read access to everywhere else in the app.

This is the same shape of bug this project's own CLAUDE.md repeatedly warns about elsewhere (a
`SECURITY DEFINER` function whose own predicate is looser than the table policy it's supposed to
stand in for) — it just hasn't been caught for this specific function yet.

**Suggested fix**: add `and app.is_owner_or_staff(p.organization_id)` to
`subscription_paid_minor`'s `where` clause (a new migration), matching what `payments_select`
itself allows. Staff already need this function (it's *why* it exists — a staff member can't sum
rows they can't individually see), so the fix should stay `is_owner_or_staff`, not narrow all the
way to owner-only.

---

## 3. UI inconsistencies — trainer is shown controls that fail, or empty pages

These are not information leaks on their own (RLS still blocks the underlying write/read), but
they contradict the "hide the link, don't just rely on the API refusing it" convention the rest of
this app follows consistently (Leads, Inventory, Expenses, WhatsApp, Financial Reports, Billing,
Activity all hide their nav entries and/or redirect non-permitted roles). Each one below is a spot
where that convention was skipped.

### 3.1 "Record payment" button shown to trainer (member detail page)
[members/[memberId]/page.tsx:423](src/app/dashboard/members/[memberId]/page.tsx:423) renders
`RecordPaymentSheet` for **every** role. There is no `canHandlePayments(ctx.role)` check anywhere
on this page. A trainer sees a fully interactive "Record payment" button; submitting it would fail
against `payments_insert`'s RLS (`is_owner_or_staff`), surfacing as a raw failure rather than the
app's own friendly refusal message.

The same page also renders "Amount paid" / "amount due" as plain text
([lines 367-403](src/app/dashboard/members/[memberId]/page.tsx:367)) with no financial-visibility
gate at all — unlike the *lifetime value* section 30 lines above it, which is correctly wrapped in
`showFinancials` ([line 146](src/app/dashboard/members/[memberId]/page.tsx:146)).

### 3.2 Mobile "New Payment" tab shown to trainer
The desktop Overview page correctly hides its payment button for trainer:
`{ctx.role !== "trainer" ? <AddPaymentGlobalSheet ... /> : null}`
([dashboard/page.tsx:525](src/app/dashboard/page.tsx:525)). The **mobile bottom-tab-bar**
equivalent does not carry the same check — [dashboard-chrome.tsx:88](src/app/dashboard/dashboard-chrome.tsx:88)
renders `AddPaymentGlobalSheet` for the "New Payment" tab unconditionally, for every role. A
trainer on a phone gets a working-looking search-member-and-pay flow the desktop UI was
specifically built to hide from them.

### 3.3 "Payments" nav link and page have no role gate
Every other owner/staff-restricted nav entry declares `roles: ["owner", "staff"]` (or
`["owner"]`) in [nav-items.ts](src/app/dashboard/nav-items.ts:127) — Leads, Expiry Watch,
Inventory, Expenses, WhatsApp, Financial Reports, Subscription, Activity all do. **"Payments" and
"Plans" have no `roles` field at all**, so trainer sees "Payments" in the sidebar/drawer.
[dashboard/payments/page.tsx](src/app/dashboard/payments/page.tsx:44) also has no role check or
redirect — it queries `listPaymentsForBranch` for every role and just gets an empty result back
for trainer (RLS), rather than showing an appropriate empty/disabled state the way Leads does.

("Plans" having no role restriction is correct — trainers are meant to see the plan catalogue, it's
read-only informational data, not money.)

### 3.4 "Add member" button not gated, despite the page already computing the flag it needs
[members/page.tsx:196](src/app/dashboard/members/page.tsx:196) computes
`canManageMembers = ctx.role !== "trainer"` and correctly uses it to hide the "Import members"
button ([line 212](src/app/dashboard/members/page.tsx:212)) and gate the per-row edit/delete
controls (`canManage={canManageMembers}`, line 315) — but the primary **"Add member"** link right
next to "Import members" ([lines 213-219](src/app/dashboard/members/page.tsx:213)) is not wrapped
in the same check. A trainer sees a live "Add member" CTA.

### 3.5 `/dashboard/members/new` has no role gate at all
Following on from 3.4: even if the button were hidden, the route itself
([members/new/page.tsx](src/app/dashboard/members/new/page.tsx)) has no redirect for `ctx.role ===
"trainer"`, unlike `/dashboard/audit-log` and `/dashboard/expenses`, which both explicitly redirect
non-owners. A trainer who reaches this URL directly gets a fully working "create member" form that
will fail only when they try to submit it (`members_insert` RLS).

### 3.6 Inconsistent defense-in-depth on payment/sell actions
[members/actions.ts](src/features/members/actions.ts:199) and
[subscriptions/actions.ts](src/features/subscriptions/actions.ts:128) (freeze/unfreeze) both
explicitly re-check `ctx.role === "trainer"` server-side, documented inline as *"defense-in-depth,
not the only gate."* [payments/actions.ts](src/features/payments/actions.ts) and
[sell-with-payment-actions.ts](src/features/subscriptions/sell-with-payment-actions.ts) — which
back the "Record payment" and Add-Member-with-payment flows described above — have **no equivalent
check** and rely solely on RLS. Not a live hole, but it's the one place this app's own established
pattern (checked in two other feature modules) wasn't carried over, and it means a trainer's
blocked write surfaces as a raw database error instead of the app's usual plain-language refusal.

### 3.7 (Minor) Expiry Watch reachable directly by trainer
The nav link is correctly hidden (`roles: ["owner", "staff"]`,
[nav-items.ts:127](src/app/dashboard/nav-items.ts:127)) and sending a reminder is correctly
refused server-side, but `/dashboard/expiry-watch` itself has no redirect for a trainer who
navigates there directly. Low risk — the underlying data is just the members list, which trainer
can already see via Members — but worth the same treatment as everything else in this list for
consistency.

---

## 4. Recommendations, in priority order

1. **Fix `subscription_paid_minor()`** (new migration) — add
   `and app.is_owner_or_staff(p.organization_id)` to its `where` clause. This is the only genuine
   data-exposure bug found; everything else in this report is presentation-layer inconsistency.
2. **Gate the payment UI on the member-detail page** behind `canHandlePayments(ctx.role)` —
   hide the "Amount paid"/"amount due" block and the "Record payment" button entirely for trainer,
   the same way `showFinancials`/`canSeeFinancialReports` already gates lifetime value on the same
   page.
3. **Fix the mobile "New Payment" tab** — either wrap it in `role !== "trainer"` in
   `dashboard-chrome.tsx` (matching the desktop Overview button), or better, move the check inside
   `AddPaymentGlobalSheet` itself so the two call sites can never drift apart again the way they
   just did.
4. **Add `roles: ["owner", "staff"]` to the "Payments" nav entry**, and give
   `/dashboard/payments/page.tsx` the same "skip the query, show an appropriate state" treatment
   Leads already has for a role it shouldn't run the query for at all.
5. **Apply `canManageMembers` to the "Add member" button** on the Members list, and add a
   trainer redirect to `/dashboard/members/new` (mirroring `audit-log`/`expenses`).
6. **Add the same `ctx.role === "trainer"` defense-in-depth check** to `payments/actions.ts` and
   `sell-with-payment-actions.ts` that `members/actions.ts`/`subscriptions/actions.ts` already have,
   for a consistent, friendly refusal message instead of a raw RLS error.
7. **(Optional, low priority)** Add a trainer redirect to `/dashboard/expiry-watch` for
   consistency with every other role-restricted page.

## 5. What NOT to change

- Trainer's **read-only, branch-scoped access to Members and Subscriptions** is correct and
  intentional (matches the product's stated design — trainers need to see who they're training and
  their membership status, nothing more). Do not narrow this further.
- Trainer's visibility of the **staff directory** (names/roles/branches, no contact info) is
  correctly minimal already — no change needed.
- Trainer's **`trainer_id` assignment** on `member_subscriptions` (personal-training assignment at
  sale time) is a business feature, not a permission — any staff member's id can technically be
  stored there, but the picker UI already filters to `role === "trainer"` rows
  ([members/new/page.tsx:47](src/app/dashboard/members/new/page.tsx:47)). No action needed.
