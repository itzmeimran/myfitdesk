# Member → Membership → Payment → Renewal rework

Working document for the "review and improve the complete Member → Membership → Payment →
Renewal flow" task. **Status: COMPLETE — every activity in §4 is built, and D-1 … D-8 are all
closed.** What was done and how it was verified is in [§6](#6-what-was-built-2026-09-07); what
this environment could *not* verify is in [§7](#7-what-is-still-unverified) and needs a session
with live database access.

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

All eight are now fixed — see [§6](#6-what-was-built-2026-09-07) for what each fix is.

| # | Defect | Evidence | Status |
| --- | --- | --- | --- |
| **D-1** | **Recording a payment never touches the membership at all.** `recordPaymentCore` inserts one `payments` row and returns. There is no renewal code path anywhere in the app. | `src/features/payments/record-payment-core.ts` | **fixed** |
| **D-2** | **There is no way to renew the same plan.** The only term-creating flow is `SellMembershipForm`, and the "Change plan" call site *excludes the member's current plan* from the picker. So a member on Monthly literally cannot buy Monthly again from their profile. | `SellMembershipForm.tsx` (`selectablePlans` filter), member detail page | **fixed** |
| **D-3** | **Renewing while active destroys unused paid time.** `SellMembershipForm` defaults `startDate` to **today**. A sale overlapping a live term makes `sellMembershipCore` return `needsConfirmation`; accepting it sets the old term to `cancelled` and starts the new one today. Renewing on 7 Sep against a 1–30 Sep term silently burns 23 paid days — exactly the "07 Sep → 06 Oct" overlap-waste in the brief. | `sell-membership-core.ts` supersede branch | **fixed** |
| **D-4** | **"Not tied to a specific membership" is the default** in the payment form, with no preselection and no amount prefill, even when the member holds a live plan. Produces orphan payments. | `RecordPaymentForm.tsx` (`defaultValue=""`) | **fixed** |
| **D-5** | **Global Add-Payment dead-ends on an unknown member** — renders the flat text "No members match." with no way forward. | `AddPaymentGlobalSheet.tsx` | **fixed** |
| **D-6** | **A pending (UPI) payment has nothing to extend on confirmation.** Even once renewal exists, the intent must survive from "recorded" to "confirmed", or a pending payment either extends too early (fails TEST 10) or never extends at all. | no mechanism existed | **fixed** |
| **D-7** | **Refund leaves membership and money contradictory.** `refundPayment` flips the payment row only, by explicit design comment — the term it paid for stays active, with nothing surfaced to the owner. | `payments/actions.ts` | **fixed** |
| **D-8** | **Payment date does not reach the membership.** `paid_at` is backdatable (good, `paid-at.ts`), but no term start is derived from it, because no linkage exists. | — | **fixed** |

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

## 3. Foundations (built in the previous session)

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

## 4. Activity tracker — all complete

Every item below is built, type-checked, linted, production-built and covered by the test
suites in `scripts/`. What could not be verified from this environment is listed in
[§7](#7-what-is-still-unverified).

### Server

| # | Activity | Status | Landed in |
| --- | --- | --- | --- |
| 1 | `renew-membership-core.ts` — create a term from a resolved placement | `[x]` | `src/features/subscriptions/renew-membership-core.ts` (+ `renewal-placement.ts`) |
| 2 | `recordPaymentCore` accepts a `renewalIntent`; term-then-payment ordering with a compensating delete | `[x]` | `src/features/payments/record-payment-core.ts` |
| 3 | `materialiseRenewalIntent`, shared by `confirmPayment` and `settleGatewayPayment` | `[x]` | `src/features/subscriptions/renewal-intent.ts` |
| 4 | `cancelPendingPayment` materialises nothing — asserted, and covered by a test | `[x]` | `payments/actions.ts` |
| 5 | `refundPayment` gains the membership decision | `[x]` | `payments/actions.ts` + `RefundPaymentPanel.tsx` |
| 6 | `recordMemberPayment` — the three targets, keeping the duplicate and billing guards | `[x]` | `payments/actions.ts` |

### UI

| # | Activity | Status | Landed in |
| --- | --- | --- | --- |
| 7 | `RecordPaymentForm` rebuilt around `MemberPaymentContext` | `[x]` | `components/RecordPaymentForm.tsx` |
| 8 | `RecordPaymentSheet` + member detail page take the context | `[x]` | `components/RecordPaymentSheet.tsx`, `dashboard/members/[memberId]/page.tsx` |
| 9 | Global Add-payment: real "No member found" state → Add new member | `[x]` | `components/AddPaymentGlobalSheet.tsx` |
| 10 | `AddMemberWizard` embeddable — `onCompleted`, prefill, hidden trigger | `[x]` | `components/AddMemberWizard.tsx` |
| 11 | A real **Renew** action on the member detail page | `[x]` | `dashboard/members/[memberId]/page.tsx` |

### Verification

| # | Activity | Status | Notes |
| --- | --- | --- | --- |
| 12 | Unit tests for `resolveRenewalPlacement` | `[x]` | `scripts/test-renewal-placement.mjs` — **20/20** |
| 13 | Integration pass covering the flow | `[~]` | Done against an in-memory PostgREST stand-in (`scripts/test-payment-renewal-flow.mjs` — **16/16**). **Not** against the live project: this environment has no Supabase egress. See §7. |
| 14 | Browser verification | `[ ]` | **Not possible here** — no egress and no credentials, so no signed-in session exists to drive. See §7. |
| 15 | `tsc` / `eslint` / `next build` | `[x]` | All clean; build used a throwaway `.env.local`, removed immediately and never committed. |
| 16 | Update CLAUDE.md and AUDIT-BACKLOG.md | `[x]` | CLAUDE.md has a new section. No open AUDIT-BACKLOG item is closed by this pass — the nearest, M-18, is unchanged — so nothing there was ticked. |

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
- **Decided, and worth flagging to the owner**: for an expired member, a fresh term starts from
  the **payment date**, even when that payment is backdated to before the old expiry. The form
  shows the resulting period before recording, so the choice is at least visible rather than
  silent. Change it to "today" if the owner would rather a backdated payment never back-date a
  membership.
- **Still open**: a renewal is a term *and* the money for it, so the member-detail "Renew"
  button runs through the payment form. Renewing without collecting anything is still done via
  "Change plan" / "Sell a membership", which now default to the chained start date rather than
  today. If gyms want a no-payment renewal as its own button, that is a small addition on the
  same `renewMembershipCore`.

---

## 6. What was built (2026-09-07)

### The placement rule is the whole thing

`resolveRenewalPlacement` (`src/core/membership/renewal.ts`, already present) is now actually
used, by three call sites that all route through one server-side loader,
`resolveMemberRenewalPlacement` (`src/features/subscriptions/renewal-placement.ts`), so the
form's preview, the immediate write and a pending payment's parked intent cannot disagree
about where a term lands. Pending intents are folded in as reserved terms by the same helper
everywhere, rather than being re-queried per call site.

**A client cannot talk the server into overlapping a term the member already owns.** A caller
may ask where a *fresh* term should begin (the payment date); while chaining, the requested
start is ignored outright. That is asserted by a test.

### Creating a term, immediately or later

- `renewMembershipCore` resolves the placement and then delegates everything else —
  branch, currency, plan snapshot, the supersede warning and its restore-on-failure
  compensation — to the existing `sellMembershipCore`. There is no second copy of any of it.
- `recordPaymentCore` gained an optional `renewalIntent`. Money that has landed creates the
  term first and points the payment at it; **if the payment insert then fails, the term is
  hard-deleted** (its id is known, nothing can reference it yet) so a member is never left
  holding a membership nobody paid for. Covered by a test that injects the failure.
- Money that has *not* landed (UPI) creates nothing and parks the intent on the payment row.
  `materialiseRenewalIntent` turns it into a term at the moment the payment succeeds — and
  only then. It is called from `confirmPayment` and `settleGatewayPayment`, in both cases
  after the status-guarded UPDATE, so only a row that call actually transitioned gets a term.

### Things the implementation had to decide that §2 did not cover

- **"Switch now" is refused for UPI**, plainly and up front. Parking that intent would book
  days the live term still holds and then fail `no_overlapping_terms` at confirmation — after
  the transfer had been taken; cancelling the live term up front for money that has not
  arrived is exactly what the deferral exists to prevent. The form disables the option and
  says why; the server refuses it regardless.
- **Materialisation does not re-place the term.** The dates the member was shown are the dates
  they get. A genuine conflict (something else took those days while the transfer sat pending)
  comes back as a human-readable message naming the plan and the period, with the money left
  recorded and the intent left visible for an owner to resolve. A *race* — two calls
  materialising the same intent — is told apart from that by re-reading the row, and reports
  `already`.
- **`confirmPayment` raises a materialisation failure last**, after the receipt and
  notification have gone out. The money is confirmed and stays confirmed; only then is the
  membership problem put in front of the owner, who is the one person able to fix it.
- **The membership's price and the amount collected are separate fields.** A member can pay a
  deposit against a full-price term, and the term still records what it cost.
- **`recordPayment` (the old action) is deleted.** It had no callers left, and leaving a second
  payment entry point that never asks what the money is for is the defect this pass exists to
  close.
- **`sellMembershipCore`'s side effects were extracted** to `membership-created-effects.ts`, so
  a UPI renewal gets the same notification and "your membership is set up" email a cash one
  does. Before this they lived inline in one path only.
- **The sell/change-plan form's start date now defaults to the resolved chain start**, not
  today — D-3 applied to that form too, not just to the payment path.

### What a payment is for, in the UI

`RecordPaymentForm` is rebuilt around `MemberPaymentContext` and runs in the order the desk
works in: member → current membership → what this is for → package → amount → date → method →
confirm. The target defaults per §2's table, the amount follows it until typed over, and a
renewal shows its exact resulting period *before* anything is recorded. Both existing
warning flows — the duplicate challenge and the supersede confirmation — are intact, and
neither counts as success.

---

## 7. What is still unverified

**This environment has no network egress to Supabase and no credentials** (`curl` to the
project returns `000`; there is no `.env.local`). That rules out two of the sixteen
activities as written, and they are recorded here rather than glossed over:

- **No live-database pass.** Nothing in this change has run against real Postgres, real RLS or
  the real `no_overlapping_terms` / `payments_renewal_intent_*` constraints. The stand-in in
  `scripts/lib/fake-supabase.mjs` enforces `no_overlapping_terms` and returns a real `23P01`,
  which is the one constraint the code's behaviour genuinely depends on — but it is a
  stand-in, not Postgres.
- **No browser pass.** With no way to sign in, no dashboard screen can be reached, so the new
  form, the Renew button, the refund panel and the "no member found → add member" flow have
  been type-checked and production-built but not clicked.
- **Migration `0043` is reported as applied** by the session that wrote it; that could not be
  re-confirmed from here.

**What a session with live access should do first**, in this order:

1. Renew a live member with cash. Confirm the new term starts the day after the old one ends
   and the old one is still `active`.
2. Renew the same member twice more. Confirm three stacked terms and three separate payments.
3. Renew by UPI. Confirm **no** new term exists and the payment row carries `renewal_*`.
   Reject it: confirm still no term. Repeat and confirm it: confirm exactly one term appears.
4. Refund a payment that fully funds a live term, choosing "cancel this membership too", then
   another choosing "keep the membership running". Confirm both behave as labelled.
5. Search the global Add-payment sheet for a name that does not exist, add the member through
   it with "Pay later", and confirm it drops back with that member selected.

Then delete every test row.
