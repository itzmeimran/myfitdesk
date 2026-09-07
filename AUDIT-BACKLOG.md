# Pre-launch audit — remediation backlog

Source: the QA/production-readiness audit run on **2026-09-07** against commit `671da12`,
the live Supabase project, and Vercel production `dpl_EUpLpwhR`.
Full report: https://claude.ai/code/artifact/300fcbf5-2164-4f91-b342-e64c60317e46

**39 defects (2 critical, 9 high, 19 medium, 9 low) + 10 enhancements.**

This file is the working tracker. Update the status box as items land; when a batch is
finished, fold what future sessions need to know into `CLAUDE.md` and keep this file as
the audit trail of what was found and what was done about it.

Status key: `[ ]` not started · `[~]` in progress · `[x]` done · `[!]` blocked / needs the owner

**Adjacent work, tracked elsewhere:** the Member → Membership → Payment → Renewal rework
([MEMBERSHIP-PAYMENT-RENEWAL.md](MEMBERSHIP-PAYMENT-RENEWAL.md), migration `0043`) rewrote
`recordPaymentCore`, the payment form and `refundPayment`, and extracted
`sellMembershipCore`'s side effects. It closes none of the items below — **M-18 is unchanged**,
still `[~]` — but it is the reason those files look different from the audit snapshot.

---

## How findings were verified

Anything marked **Verified** in the report was reproduced against the **live** database —
role behaviour by impersonating the real `qa-staff`, `qa-trainer` and `owner@fitdesk.demo`
tokens inside Postgres, with every write test inside a rolled-back transaction. Nothing in
production was created, altered or deleted.

**Not covered, and still untested:** authenticated UI flows (no working credentials this
session — the local `SUPABASE_SECRET_KEY` is a placeholder and the Admin API returns
`Invalid API key`), and every third-party integration (Razorpay, WhatsApp, MSG91, Resend).
Findings in those areas are traced from source and need a signed-in pass to close out.

---

## P0 — must land before a single paying gym

| ID | Title | Touches | Status |
| --- | --- | --- | --- |
| C-1 | Payment webhook settles without verifying the amount | `settle-gateway-payment.ts`, webhook route, `providers/*` | `[x]` |
| C-2 | Staff can reset the invoice sequence and jam the till | migrations `0036`+`0038` | `[x]` **applied** |
| H-1 | No error boundaries anywhere | new `error.tsx` / `not-found.tsx` | `[x]` |
| H-4 | `payments.subscription_id` + `member_subscriptions.plan_id` have no FK | migration `0037` | `[x]` **applied** |
| H-6 | Member with a booked renewal can't change plans (`.maybeSingle()`) | `sell-membership-core.ts` | `[x]` |
| H-5 | Changing a plan destroys the remaining term, no confirmation | `sell-membership-core.ts` + sell UI | `[x]` |
| H-2 | Rate limiter is in-memory — inert on Vercel | migrations `0039`+`0040`, `core/rate-limit.ts` | `[x]` **applied** |
| H-3 | Refunds retroactively rewrite a closed month's revenue | dashboard + reports queries | `[x]` no migration needed |
| M-4 | No duplicate-payment detection; staff can't see colleagues' payments | migration `0041` | `[x]` **applied** |
| M-16 | Leaked-password protection disabled; no strength rules | **Supabase dashboard** | `[!]` |
| M-19 | No terms / privacy policy / consent | **legal + new routes** | `[!]` |

**P0 is code-complete.** The only two open items are the ones that are not code
(M-16 is a dashboard toggle; M-19 needs drafting and probably legal review).

### Landed so far — and how each was actually verified

Nothing below was signed off on `tsc`/`eslint` alone; that combination is exactly what
missed every one of these in the first place.

- **C-1** — `VerifiedWebhookEvent` gained `amountMinor`/`currency`; the Razorpay parser now
  extracts what actually moved (payment entity → order `amount_paid` → link amount, in that
  order of authority); `settleGatewayPayment` reads the row *before* the guarded update and
  refuses with a new `amount_mismatch` outcome when the figures disagree. The webhook records
  the discrepancy on the event row and leaves the payment pending. `observedAmountMinor` is a
  **required** field, so a future caller cannot silently opt out the way the webhook had.
  *Verified:* 15/15 in a throwaway harness driving the real parser with genuine Razorpay
  payload shapes — including a `payment_link.paid` where the link says ₹5,000 and the payment
  says ₹1, which is the exact reported hole. Partial, over-payment, wrong-currency and
  missing-amount cases all blocked; exact match and case-differing currency still settle.
- **C-2** — `next_invoice_number` was **SECURITY INVOKER**, so it depended on the very policy
  that needed removing; dropping the policy alone would have broken every payment in the app.
  `0036` converts both allocators to `SECURITY DEFINER` with a pinned `search_path` first,
  then drops `document_sequences_write`, then revokes `anon` execute.
  *Verified:* applied to the live schema inside a rolled-back transaction — a staff token's
  sequence reset went 2 rows → **0**, and that same staff token still allocated `DG-2026-0095`,
  proving payments keep working.
- **H-1** — `global-error.tsx` (inline-styled, since it replaces the root layout and cannot
  rely on Tailwind or the brand fonts loading), `app/error.tsx`, `dashboard/error.tsx` (inside
  the chrome, so nav survives), `not-found.tsx`, all on a shared `ErrorState`.
  *Verified:* rendered in the browser — the 404 shows in the app's own palette with a working
  action, not Next's bare white page.
- **H-4** — `0037` adds both composite FKs plus their supporting indexes.
  *Verified:* applied live inside a rolled-back transaction — a bogus `subscription_id` and a
  bogus `plan_id` are both **refused**, while a null `subscription_id` is still accepted
  (MATCH SIMPLE), so non-membership payments and custom plans keep working.
- **H-6** — the overlap check no longer uses `.maybeSingle()`; every overlapping term is
  superseded. *Verified:* built the unfixable state (a current term + a booked renewal) live
  and confirmed the check returns **2** rows where the old code errored, and that the new sale
  then inserts.
- **M-18** (pulled forward, same function) — the rollback now restores each superseded term to
  its *own* prior status and **checks the result**. A failed restore used to be discarded
  silently, leaving the member with no membership and showing only the original error; it now
  returns an explicit "check their memberships" message.
- **H-5** — `sellMembershipCore` now refuses to cancel a live term unsighted. The first call
  returns `needsConfirmation` listing each term it would destroy (plan name, period, amount
  paid, days still unused, frozen or not — every field read off the row; no refund figure is
  invented, since this schema has no proration to derive one from). Only a second call
  carrying `confirmSupersede` proceeds, and the flag is a **required** input rather than a
  defaulted one, so a new call site has to decide deliberately. The Add-Member wizard passes
  `false` and turns the (unreachable) case into a visible error rather than a silent deletion.
  *Verified:* ran the exact overlap query the action now issues against the live database for
  a real member — Radhika Shenoy, mid-way through a ₹27,000 Annual — and it returns
  `Annual · 2026-05-25 → 2027-05-24 · 2700000 INR · 259 days remaining`, which is precisely
  what the owner is now shown before anything is cancelled. Previously that term was destroyed
  with no dialog at all.
  *Not verified:* the rendered confirmation panel. The browser pane in this environment holds
  a 0×0 viewport, so React clicks could not be landed to open the sheet. The server-side gate
  — the part that actually enforces this — is confirmed; the JSX that displays it is not.
- **H-2** — counting moved into Postgres (`consume_rate_limit`, `0039`) as one atomic upsert,
  reached through the **service client** so the RPC can stay `service_role`-only: the key is
  caller-supplied, so a signed-in user able to call it could exhaust another org's bucket by
  guessing an id. `checkRateLimit` is now async — all 11 call sites `await` it, and TypeScript
  finds a forgotten one because a bare Promise in a boolean position is a type error. Falls
  back to the old per-process counter if Postgres is unreachable: weaker, but still *a* limit,
  and deliberately not fail-closed, since refusing password resets because a counter table is
  down turns a limiter outage into an account-lockout outage.
  *Verified:* against the live function — 3-limit returns true, true, true, **false**, false,
  and an independent key is unaffected. Grants confirmed revoked for `anon` and `authenticated`.
- **H-3** — no schema change was needed; `refunded_at` has existed since `0023` and simply was
  not being read. Gross for a period is now `status in (succeeded, refunded)` by `paid_at` — a
  payment refunded later *was* collected then — and refunds are counted separately by
  `refunded_at`, landing in the period they actually happened. Net = gross − refunds. Applied
  in both `getRevenueSummary` and the reports aggregation, and the report page, PDF and CSV all
  now show net with the refund stated rather than gross under a "revenue" heading.
  *Verified:* recomputed across three real months of Demo Gym data —
  **June: was ₹29,972, now ₹32,772 and stable** (the ₹2,800 refunded on 4 July is no longer
  deducted from June); **July: gross ₹50,657, refunds ₹2,800, net ₹47,857**, so the refund now
  appears in the month it happened instead of nowhere at all.
- **M-4** — a `SECURITY DEFINER` function (`0041`) answers yes/no about the payment being typed
  right now. This avoids the trap in the audit's own suggested fix: widening `payments_select`
  so staff can see colleagues' payments would hand them the gym-wide takings that P0.2/`0025`
  exist to withhold. A boolean about a payment the caller is already entering leaks nothing.
  `recordPaymentCore` stops and returns `duplicateSuspected`; the form asks; the server refuses
  without the flag.
  *Verified:* live — matching member+amount+method returns true; a different amount, a different
  method, and a member in another organization all return false; and the trainer still reads
  **0** payment rows, so the financial boundary is untouched.
- **L-6** (partial) — `search_path` pinned on both invoice allocators as part of `0036`.
  `app.set_updated_at` still outstanding.

### Migrations applied to the live project (via Supabase MCP, 2026-09-07)

`0036_lock_document_sequences`, `0037_payment_subscription_plan_fks`,
`0038_revoke_invoice_allocators_from_public`, `0039_shared_rate_limits`,
`0040_revoke_rate_limit_fns_from_client_roles`, `0041_recent_duplicate_payment_check`.

Post-apply verification against the live database, all passing: a staff token's attempt to
reset the invoice sequence updates **0** rows (was 2) and to delete it **0** rows, while that
same token still allocates `DG-2026-0095` and can still read the sequence; a payment with a
bogus `subscription_id` is refused, one with **another org's** subscription is refused by the
composite key, a null `subscription_id` is still accepted; and a plan with membership history
can no longer be hard-deleted. Grants confirmed: `anon` revoked on both allocators,
`authenticated` retained on `next_invoice_number` (required — payments break without it),
`service_role` retained on both.

**Locking down a Postgres function silently needs BOTH revokes — this bit twice.**

- `0036` wrote `revoke execute ... from anon`. No-op: Postgres grants EXECUTE to `PUBLIC` by
  default and `anon` inherits from there, so revoking a role-specific grant the role never
  held did nothing. Fixed by `0038` (revoke from `PUBLIC`, grant back explicitly).
- `0039` then wrote `revoke execute ... from public`. Also not enough: Supabase ships
  `alter default privileges ... grant execute on functions to anon, authenticated,
  service_role`, so a new function gets **explicit** role grants as well. Fixed by `0040`.

Both times the SQL read correctly and did nothing, and both times only
`has_function_privilege()` afterwards showed it. **Write both revokes, and always verify.**

### Signed-in UI verification (2026-09-07) — the audit's biggest gap, now closed

The audit could not sign in, so every UI claim was code-traced rather than clicked. That is
now done properly. The in-app Browser pane holds a 0x0 viewport while it is hidden, so React
never paints and dispatched clicks do not land; instead Chrome (already installed) is driven
headless over CDP with **real `Input.dispatchMouseEvent` / `insertText` events**, which React
responds to exactly as it would to a person. No npm install — Node 22's global `WebSocket`
speaks CDP directly. The driver is throwaway (scratchpad), not committed.

Confirmed against the live database as the real demo owner:

- Sign in reaches `/dashboard`; all **nine** dashboard screens load with no crash.
- **The dashboard arithmetic is right end to end**: Overview reads ACTIVE 24 / TOTAL 36,
  matching the ground-truth SQL for Main Branch exactly.
- **H-1** — a non-existent member id renders "We couldn't find that page" instead of Next's
  bare "server-side exception".
- **H-5** — opening Change plan on a member mid-way through a ₹27,000 Annual shows
  "THIS CANCELS THEIR CURRENT MEMBERSHIP · Annual · 25 May 2026 – 24 May 2027 · ₹27,000.00
  paid · **259 days still unused**", with the submit button disabled until the box is ticked.
- **M-4** — the first payment records silently; an identical second one is challenged with
  "THIS MAY ALREADY HAVE BEEN RECORDED", explains it may be a colleague's, and blocks submit.
  (The test payment was deleted afterwards.)
- **H-3** — Reports shows "NET REVENUE" with "₹3,86,799.00 collected less ₹16,689.00 refunded".

Two defects were found by doing this that no static check could have caught — see the
`SummaryCard` and `Sheet` commits. Both are fixed and re-verified.

### Environment note

The demo login `owner@fitdesk.demo` / `FitDesk-Demo-2026!` (as documented in CLAUDE.md) was
restored on 2026-09-07 — its stored password no longer matched, which is what blocked the
audit from signing in. `.env.local`'s `SUPABASE_SECRET_KEY` is still a placeholder, so the
Admin API and this app's own signup / invite / password-reset paths remain non-functional
**locally** until the real key is put back.

### Sequencing note — resolved

A parallel session had uncommitted work across 14 files in `src/features/payments/` (a
backdatable "payment date" feature) while this batch started, so P0 was deliberately
sequenced around it: migrations and the gateway/error-boundary/subscription files first,
none of which it touched.

That work has since landed as **`ccc25c8`** ("Add backdatable Payment Date to Record
Payment, distinct from Recorded At"), so `record-payment-core.ts`, `payments/actions.ts`,
`queries.ts` and `receipt-data.ts` are clean again. **H-3 and M-4 are no longer blocked.**

Worth noting for H-3: `ccc25c8` makes `paid_at` genuinely mean "when the money arrived"
(distinct from `created_at` = "when it was recorded"), which is exactly the distinction the
refund fix needs. A refund should land in the period it *happened*, so build on `paid_at`
rather than reintroducing a second date concept.

---

## P1 — first 30–60 days

**H-9 is done** (migration `0042`, applied). `audit_log` is append-only from every client's
point of view — an owner may read their own org's trail and can delete **0**, update **0** and
forge **0** rows; staff and trainers read none. Triggers cover `payments`,
`member_subscriptions`, `membership_plans` and `staff_memberships`, capturing actor,
before/after and `changed_fields` (a no-op UPDATE is skipped rather than recorded as noise).

The other half closes the hole itself: a settled payment's `amount_minor`, `currency`,
`method`, `paid_at`, `member_id`, `branch_id`, `organization_id` and `created_at` are now
**immutable**. Verified against the whole codebase first — no code path updates any of them on
an existing payment, so this breaks nothing; `postgres` is exempt so a deliberate correction is
still possible from SQL, which is the friction this is for.

Verified live: an owner token's amount rewrite and back-dating are both **refused**, while a
legitimate refund still succeeds (160 rows, 160 audit rows, actor captured,
`changed_fields = status,refunded_at,refunded_by`). Then through the real UI: recording a
payment produced an `INSERT` audit row with the actor set, and Overview/Members/Payments/
Reports/Plans all still load. Test rows removed afterwards.

**Still to build:** nothing surfaces the trail — an owner-facing audit screen is a follow-up.


| ID | Title | Status |
| --- | --- | --- |
| H-9 | No audit log; owner can rewrite settled payments untraceably | `[x]` **applied** (`0042`) |
| H-8 | Plan member-limit under-counts for branch-scoped staff (36 vs 54) | `[ ]` |
| H-7 | Staff can rewrite/falsify any notification in the org | `[ ]` |
| M-14 | Encrypted gateway/WhatsApp secrets readable by staff via PostgREST | `[ ]` |
| M-1 | Invoice numbers not gapless; 14 succeeded payments have none | `[ ]` |
| M-11 | Reminder cron fails silently, can't dedupe, UTC-dependent | `[ ]` |
| M-12 | Failed webhook events recorded but never surfaced or retried | `[ ]` |
| M-9 | Username logins have no password-recovery path | `[ ]` |
| M-13 | A member can never be moved between branches | `[ ]` |
| M-3 | Almost no max-length or range validation anywhere | `[ ]` |
| M-18 | `sellMembership` supersede+insert is not atomic | `[~]` restore-failure now surfaced; still not one transaction |
| M-10 | Four Settings controls do nothing | `[ ]` |

## P2 — once P0/P1 are clear

| ID | Title | Status |
| --- | --- | --- |
| M-2 | Rejecting a payment writes the rejecter into `confirmed_by` | `[ ]` |
| M-5 | Deleted member keeps an active term; restore can fail on the phone index | `[ ]` |
| M-6 | SMS reminders: no role check, no billing guard, no rate limit | `[ ]` |
| M-7 | Freeze/unfreeze use UTC `todayIsoDate()` — timezone bug re-entry | `[ ]` |
| M-8 | Staff temp passwords generated with `Math.random()` | `[ ]` |
| M-15 | All staff can read colleagues' phone/email/username | `[ ]` |
| M-17 | Multi-org membership resolved non-deterministically (`.limit(1)`, no order) | `[ ]` |
| L-1 | Invoice prefix changes if the gym is renamed mid-sequence | `[ ]` |
| L-2 | Year in the invoice number is decorative (sequence never resets) | `[ ]` |
| L-3 | `payment_provider_events` / `query_perf_events` grow unbounded | `[ ]` |
| L-4 | `citext` / `btree_gist` installed in `public` | `[ ]` |
| L-5 | Four `SECURITY DEFINER` functions executable by `anon` | `[ ]` |
| L-6 | Mutable `search_path` on 3 functions | `[ ]` |
| L-7 | Failed login clears the email field | `[ ]` |
| L-8 | Avatar files never deleted | `[ ]` |
| L-9 | Notification policies target `public`, not `authenticated` | `[ ]` |

---

## Needs the owner, not a code change

- **M-16** — Supabase Dashboard → Authentication → enable leaked-password protection and
  raise the minimum password length.
- **M-19** — terms and privacy policy need drafting (and probably legal review) before
  charging Indian gyms for member-data processing under the DPDP Act.
- **Applying migrations** — this session can write migration files; whether they are applied
  to the live project is the owner's call, since it has 4 real tenants on it.
- **Re-check the "JWT issued at future" error group** in Vercel after a few days of traffic.
  The retry fix (`73ee05f`) shipped after the last occurrence, so it is plausibly resolved
  but has not been observed working in production.

## Verified working — do not re-litigate

Tenant isolation (cross-org and cross-branch, all three roles), staff self-promotion,
staff confirming payments, staff archiving plans, a gym extending its own billing period,
trainer financial access, dashboard tile arithmetic, referential integrity in current live
data, cascade-delete safety, archived plans on new sales, and report-export authorization
were all tested and all hold. See §07 of the report.
