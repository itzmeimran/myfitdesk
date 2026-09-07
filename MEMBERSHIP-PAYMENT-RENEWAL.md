# Member → Membership → Payment → Renewal rework

Working document for the "review and improve the complete Member → Membership → Payment →
Renewal flow" task. **Status: audit complete, foundations built, main wiring not yet done.**
Pick up at [Remaining work](#4-remaining-work).

Read this alongside [CLAUDE.md](CLAUDE.md) (project state) and
[AUDIT-BACKLOG.md](AUDIT-BACKLOG.md) (the separate pre-launch audit backlog — a parallel
session is working through it; see the migration-numbering note below).

---

## 1. What the audit found

Traced end to end before changing anything: `members` → `member_subscriptions` → `payments`,
plus every entry point (`AddMemberWizard`, `RecordPaymentForm`, `AddPaymentGlobalSheet`,
`SellMembershipForm`), plus the Razorpay settle path and refunds.

### Data model as it actually is

| Table | Role | Notes |
| --- | --- | --- |
| `members` | person | branch-scoped, soft delete (`deleted_at`) |
| `membership_plans` | **catalogue** | `duration_days`, `list_price_minor`; archived, never deleted |
| `member_subscriptions` | **contract / term** | one row per purchased period. Snapshots `plan_name_snapshot`, `agreed_price_minor`, `list_price_minor`. `status in (active, frozen, expired, cancelled)`. GiST exclusion constraint `no_overlapping_terms` forbids two overlapping `active`/`frozen` terms for one member. |
| `payments` | money | `subscription_id` **nullable**; `status in (pending_confirmation, succeeded, cancelled, refunded)`; `paid_at` backdatable, `created_at` is "entered at" |

Term arithmetic is **inclusive of the start date** — a 30-day term starting 1 Sep ends 30 Sep
(`addDaysToIsoDate(start, duration - 1)`). Status is **derived from dates at read time**
(`src/core/membership/status.ts`); nothing in the app ever flips `active` to `expired`.

### Defects found (all confirmed by reading the code, not assumed)

| # | Defect | Evidence |
| --- | --- | --- |
| **D-1** | **Recording a payment never touches the membership at all.** `recordPaymentCore` inserts one `payments` row and returns. There is no renewal code path anywhere in the app. | `src/features/payments/record-payment-core.ts` |
| **D-2** | **There is no way to renew the same plan.** The only term-creating flow is `SellMembershipForm`, and the "Change plan" call site *excludes the member's current plan* from the picker. So a member on Monthly literally cannot buy Monthly again from their profile. | `SellMembershipForm.tsx` (`selectablePlans` filter), member detail page |
| **D-3** | **Renewing while active destroys unused paid time.** `SellMembershipForm` defaults `startDate` to **today**. A sale overlapping a live term makes `sellMembershipCore` return `needsConfirmation`; accepting it sets the old term to `cancelled` and starts the new one today. Renewing on 7 Sep against a 1–30 Sep term silently burns 23 paid days — exactly the "07 Sep → 06 Oct" overlap-waste in the brief. | `sell-membership-core.ts` supersede branch |
| **D-4** | **"Not tied to a specific membership" is the default** in the payment form, with no preselection and no amount prefill, even when the member holds a live plan. Produces orphan payments. | `RecordPaymentForm.tsx` (`defaultValue=""`) |
| **D-5** | **Global Add-Payment dead-ends on an unknown member** — renders the flat text "No members match." with no way forward. | `AddPaymentGlobalSheet.tsx` |
| **D-6** | **A pending (UPI) payment has nothing to extend on confirmation.** Even once renewal exists, the intent must survive from "recorded" to "confirmed", or a pending payment either extends too early (fails TEST 10) or never extends at all. | no mechanism existed |
| **D-7** | **Refund leaves membership and money contradictory.** `refundPayment` flips the payment row only, by explicit design comment — the term it paid for stays active, with nothing surfaced to the owner. | `payments/actions.ts` |
| **D-8** | **Payment date does not reach the membership.** `paid_at` is backdatable (good, `paid-at.ts`), but no term start is derived from it, because no linkage exists. | — |

### Already correct — deliberately left alone

- Branch isolation: both `sellMembershipCore` and `recordPaymentCore` file against the
  **member's own** `branch_id`, never the viewer's `?branch=` scope. Correct; keep.
- Money is integer minor units throughout; no float touches a currency value.
- Duplicate-payment challenge (`recent_duplicate_payment_exists`, migration 0041).
- Invoice numbers allocated only on transition to `succeeded`, guarded against double
  allocation by ordering (`settle-gateway-payment.ts`).
- `pickCurrentTerm` correctly prefers live → upcoming → most-recently-lapsed.

---

## 2. Business rules decided (implement exactly these)

Documented before implementing, per the brief's requirement 7.

### Renewal placement

```
chainable = terms where status in (active, frozen) and not deleted and end_date >= today
                     + any pending payment's unmaterialised renewal intent

if chainable is non-empty:            BASIS = "extend"
    new_start = max(chainable.end_date) + 1 day     # last, not current -> renewals stack
    new_end   = new_start + duration - 1
else:                                 BASIS = "fresh"
    new_start = requested start (the payment date), default today
    new_end   = new_start + duration - 1
```

Chaining onto the **last** end date (not the current term's) is what makes Sep → Oct → Nov → Dec
stack instead of colliding, and keeps `no_overlapping_terms` satisfiable by construction.

- **Active member renews** → extends. Never starts today, never cancels the live term.
- **Expired member pays** → fresh term from the payment/start date. Never back-fills the gap.
- **Frozen current term** → **refuse to chain** with a clear message ("unfreeze first"). A frozen
  term's `end_date` moves when unfrozen, so anything queued behind it would become wrong.

### Different plan while active (no proration — explicitly out of scope)

Two explicit choices, both showing exact resulting dates before confirming:

1. **Schedule after current** *(default)* — the new plan's term starts the day after the current
   one ends. Nothing is lost. Covers upgrade, downgrade and switch identically.
2. **Switch now** — cancels the remaining current term via the **existing** `confirmSupersede`
   flow, which already itemises days lost and money paid. Not reversible; nothing auto-refunded.

### What a payment is *for*

The payment form must ask, and default sensibly:

| Situation | Default target | Amount prefill |
| --- | --- | --- |
| Live term with an outstanding balance | **Towards current membership** | the outstanding balance |
| Live term, fully paid | **Renew / extend** (dates shown) | plan list price |
| No live term | **New membership** from the payment date | current/last plan's price |
| No membership at all | **Not tied to a membership** | blank |

"Not tied to a membership" stays available but is never the default when a membership exists.

### Payment vs membership lifecycle

- Immediate methods (cash/card/bank_transfer/cheque) → payment `succeeded` → term created now.
- UPI → payment `pending_confirmation` → **intent stored on the payment row, no term yet**.
  The term is materialised at the moment the payment succeeds (owner confirm, or gateway
  webhook). A rejected/cancelled payment materialises **nothing** — this is what satisfies
  TEST 10.
- Every payment stays its own row. A renewal creates a new term **and** a new payment; nothing is
  overwritten or merged, so revenue of ₹3,000 across three renewals stays ₹3,000.

### Refund

Payment rows are never deleted. `refundPayment` gains an explicit membership decision, shown
with its impact:

- **Revoke the period it paid for** *(default when this payment fully funds a still-live/future
  term)* → that term becomes `cancelled`. Because terms are separate rows, revoking an extension
  leaves the earlier term untouched.
- **Keep the membership** (goodwill / partial refund) → term untouched.

---

## 3. What is already built

### `supabase/migrations/0043_payment_renewal_intent.sql` — **APPLIED TO THE LIVE DATABASE**

> ⚠️ Applied via the Supabase MCP on 2026-09-07 (`version 20260907105249`, name
> `payment_renewal_intent`). Additive only: new nullable columns, check constraints every
> existing row already satisfies, one new function. The file was **renumbered 0042 → 0043**
> after a parallel session applied `0042_audit_log_and_payment_immutability` 34 seconds earlier.

- `payments.renewal_plan_id / renewal_plan_name / renewal_duration_days / renewal_start_date /
  renewal_price_minor` — the deferred membership intent (D-6). `renewal_end_date` is
  deliberately absent: it is always `start + duration - 1`, so storing it would be a second
  source of truth for one fact.
- `payments_renewal_intent_complete` — all-or-nothing (plan id stays optional, for a fully
  custom membership).
- `payments_renewal_intent_unmaterialised` — a payment cannot both point at a term and still be
  waiting to create one. This is the constraint that makes double-materialisation impossible.
- `subscription_paid_minor(uuid)` — `SECURITY DEFINER`, org+branch scoped, returns one aggregate.
  Needed because migration 0025 stops a staff member reading a colleague's payments, so any
  client-side sum of "how much has this membership been paid?" would silently under-report.
  Both revokes applied, per the 0038/0040/0041 lesson.

**Checked against the parallel session's 0042:** its `payments_money_immutable` trigger blocks
changes to `amount_minor`, `currency`, `method`, `paid_at`, `member_id`, `branch_id`,
`organization_id` and `created_at` on UPDATE. It does **not** block `subscription_id` or the new
`renewal_*` columns — so materialising an intent is permitted. No conflict.

### `src/core/membership/renewal.ts` — new, pure, no I/O

`resolveRenewalPlacement(terms, todayIso, requestedStartIso)` returning
`{ basis, startDate, anchor }`, plus `chainableTerms()` and `termEndDate()`. This is the single
encoding of the rules above and is the thing to unit-test hardest.

### `src/features/payments/payment-context.ts` — new

`getMemberPaymentContext(supabase, ctx, memberId)` returning `MemberPaymentContext`: the current
term, every offerable term with its **outstanding balance** (via the new RPC), the branch's
active plans, the resolved renewal placement (`basis` / `startDate` / `endDateForCurrentPlan` /
`blockedByFrozenTerm`), and any `pendingRenewal` already reserving days. Pending intents are
folded into the placement input so two UPI renewals taken minutes apart cannot both chain from
the same anchor and then collide at confirmation time — after the money was taken.

### `src/core/db/database.types.ts` — updated by hand

New `payments` columns on `Row` and `Insert`, and the `subscription_paid_minor` RPC signature.
(This file is hand-authored, per CLAUDE.md — keep it in sync or PostgREST's generics silently
collapse every row type to `never`.)

`npx tsc --noEmit` is **clean** at this point.

---

## 4. Remaining work

In dependency order. Nothing below has been started.

### Server

1. **`src/features/subscriptions/renew-membership-core.ts`** (new) — create a renewal term from a
   resolved placement. Reuse `sellMembershipCore`'s supersede machinery for "switch now"; do
   **not** duplicate its branch/currency/plan-snapshot resolution.
2. **`recordPaymentCore`** — accept an optional `renewalIntent`. When the payment lands
   `succeeded`, create the term and set `subscription_id`. When it lands
   `pending_confirmation`, write the `renewal_*` columns and **no** term.
   Failure ordering: create term → record payment → **on payment failure, hard-delete the
   just-created term** (its id is known and nothing can reference it yet) and surface the error.
   Same compensating-action shape `sellMembershipCore` already uses for superseded terms.
3. **`materialiseRenewalIntent(supabase, paymentId)`** (new, shared) — called from
   `confirmPayment` **and** `settleGatewayPayment`, after each one's existing status-guarded
   UPDATE and only for a row it actually transitioned. Must be idempotent; the
   `payments_renewal_intent_unmaterialised` constraint is the backstop. Handle `23P01`
   (overlap) with a human message rather than a raw PostgREST string.
4. **`cancelPendingPayment`** — confirm it materialises nothing (it should already; assert it).
5. **`refundPayment`** — add the membership decision from §2. Keep it owner-only.
6. **New combined action** `recordMemberPayment` in `payments/actions.ts` handling the three
   targets (`current` / `renew` / `none`), preserving the existing `confirmDuplicate` and
   billing guards.

### UI

7. **`RecordPaymentForm.tsx`** — rewrite around `MemberPaymentContext`: show
   Member → Current membership → Target → Package → Amount → Payment date → Method → Confirm,
   per requirement 11. Preselect and prefill (fixes D-4). Show the resulting membership period
   for a renewal *before* confirming. Keep the duplicate-warning flow intact.
8. **`RecordPaymentSheet.tsx` and the member detail page** — pass the context through instead of
   a raw `subscriptions` array.
9. **`AddPaymentGlobalSheet.tsx`** — replace "No members match." with a real empty state:
   **No member found** plus `[ + Add New Member ]`. Launch `AddMemberWizard` prefilled from the
   search query (phone if numeric, else name); on completion, if the wizard took the payment,
   close; if "Pay later", drop back into this sheet with that member already selected. Never
   create a payment against a non-existent member.
10. **`AddMemberWizard.tsx`** — add an `onCompleted({ memberId, name, phone, paymentRecorded })`
    callback plus optional prefill props and a hidden trigger, so it can be embedded. Do not
    fork it.
11. **Member detail page** — add a real **Renew** primary action (currently missing entirely,
    D-2). "Change plan" keeps excluding the current plan; "Renew" is the same-plan path.

### Verification

12. Unit tests for `resolveRenewalPlacement` — the whole TEST 3/4/5/6 matrix, plus the boundary
    cases: renewing on the last day of a term, renewing on the first day after expiry, a frozen
    anchor, a gap between a live term and an already-booked future one, and the 00:30 IST
    day-rollover.
13. Integration pass against the live project (this machine **does** have Supabase egress — set
    `NODE_EXTRA_CA_CERTS` for the AVG cert, see CLAUDE.md's Known gotchas) covering TEST 1–12,
    then delete every test row.
14. **Browser verification is required, not optional** — drive the installed Chrome headless
    over CDP (Node 22's global `WebSocket` speaks it). The in-app Browser pane holds a 0×0
    viewport while hidden, so React never paints and clicks do not land.
15. `npx tsc --noEmit`, `npx eslint .`, `npx next build` (the build needs a placeholder
    `.env.local`; remove it immediately after — never commit it).
16. Update **CLAUDE.md** with a new section, and tick the relevant items in
    **AUDIT-BACKLOG.md**.

---

## 5. Risks and open questions

- **A parallel session is applying migrations to the same live database.** Check
  `supabase_migrations.schema_migrations` before applying anything, and renumber rather than
  reusing a version. The tree already has two files that claimed 0042 (one now renumbered 0043).
- **Live production data**: 74 members, 126 subscriptions, 191 payments. Every migration here
  must stay additive, and any test rows created must be deleted afterwards.
- **Staff RLS blindness** (migration 0025) is the recurring trap in this area. Any "how much is
  owed / how much was paid" figure must come from an aggregate RPC, never a client-side sum.
- **Gap chaining**: a live term ending 30 Sep plus an already-booked 1–30 Nov term makes a
  renewal start 1 Dec, leaving October empty. That is deliberate — chaining from the maximum end
  date is the only placement that cannot violate the exclusion constraint — but confirm it reads
  correctly in the UI.
- **Not decided**: for an expired member, whether a fresh term should start from the payment date
  or from today when a payment is backdated to *before* the old expiry. The current
  implementation uses the payment date; flag it to the owner if that is surprising.
