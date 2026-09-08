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

**The owner-facing screen that was missing now exists**: `/dashboard/audit-log` ("Activity" in
the nav, owner-only). `src/features/audit-log/queries.ts` reads the trail newest-first,
cursoring on `id` rather than `at` — several rows written by one statement (e.g.
`sell_membership_write` cancelling two terms and inserting a third) share the exact same `at`,
since Postgres's `now()` is constant for a statement's duration, so an `at`-only cursor could
silently drop or duplicate rows across a page boundary. Actor names are resolved via
`org_staff_directory` (0052) — the same names-only RPC every other non-owner-facing screen uses,
reused here even though the *page* is owner-only, since the row itself never carries more than a
`user_id`. Each row summarizes what happened; expanding one shows, for an `UPDATE`, only the
fields that actually changed (old → new, with `created_at`/`updated_at` filtered out as noise —
every audited row has those, so they say nothing about *what* changed) and, for an `INSERT`/
`DELETE`, the record's own fields minus a few purely internal ones (`id`, `organization_id`,
`created_at`, `updated_at`). No new access was opened: RLS already restricted `audit_log` to an
owner reading their own organization, so this is a client for data that was already reachable via
the SQL Editor, not a new exposure.
`database.types.ts` gained the `audit_log` table (it had never been added there, despite the
table existing since `0042` — an oversight this pass closed as a side effect).
**Verified against a local PostgreSQL 16 replica**: triggered a real `UPDATE` on
`membership_plans` as an authenticated owner and confirmed the resulting row's `changed_fields`
reads `{updated_at,list_price_minor}` — exactly what the UI's noise-filtering is built to handle;
confirmed the owner's `select ... order by id desc` reads all 4 rows for their org while the same
query as staff reads **0**; confirmed a second organization's rows are invisible to the first
owner (`0` cross-org leak); confirmed `org_staff_directory` resolves both seeded users' names
correctly for the actor-name lookup. `tsc`/`eslint`/`next build` all clean.
**Not verified**: the live project (no egress from this session) and a signed-in browser click-
through — the row's expand/collapse and the "Load more" pagination action are type-checked and
production-built but unclicked.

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
| H-8 | Plan member-limit under-counts for branch-scoped staff (36 vs 54) | `[x]` (`0044`) — **applied** |
| H-7 | Staff can rewrite/falsify any notification in the org | `[x]` (`0045`) — **applied** |
| M-14 | Encrypted gateway/WhatsApp secrets readable by staff via PostgREST | `[x]` (`0046`) — **applied** |
| M-1 | Invoice numbers not gapless; 14 succeeded payments have none | `[x]` (`0047`) — **applied** |
| M-11 | Reminder cron fails silently, can't dedupe, UTC-dependent | `[x]` (`0048`) — **applied** |
| M-12 | Failed webhook events recorded but never surfaced or retried | `[x]` (`0049`) — **applied** |
| M-9 | Username logins have no password-recovery path | `[x]` already shipped in `c55aabe` — verified, not rebuilt |
| M-13 | A member can never be moved between branches | `[x]` no migration needed |
| M-3 | Almost no max-length or range validation anywhere | `[x]` no migration needed |
| M-18 | `sellMembership` supersede+insert is not atomic | `[x]` (`0056`) — genuinely one transaction now |
| M-10 | Four Settings controls do nothing | `[x]` (`0050`) — **applied** |

**P1 is now fully code-complete — all 12 of 12 — and migrations `0044`–`0050` have been applied
to the live project** (by the owner via the SQL Editor, 2026-09-08, in one transaction). The two
privilege checks `0047` asks for came back as expected afterwards: `next_invoice_number` is
**false** for `authenticated` and **true** for `service_role`, so the "both revokes" trap did not
recur. M-18's remaining half is closed by `0056` — see below. **`0056` (along with `0051`–`0055`)
has since also been applied to the live project**, 2026-09-08, via a combined script run in the
SQL Editor; `has_function_privilege('anon', 'public.sell_membership_write(...)', 'execute')`
confirmed `false` immediately after.

**M-18's other half — `sell_membership_write` (`0056`).** Cancel-then-insert was two separate
RLS-client calls with manual restore-on-failure compensation, added by the P0 pass: correct
when the insert failed cleanly, but not atomic — a crash or connection drop between the two
calls left a member with every overlapping term cancelled and no replacement, with nothing left
running to fix it. PostgREST has no multi-statement transaction of its own, so the only way to
get one is a Postgres function: `sell_membership_write` (`SECURITY DEFINER`) does the cancel and
the insert as one statement from the caller's side, and Postgres runs everything a function does
inside the single statement that invokes it — an unhandled exception from the insert
(`no_overlapping_terms`, the price-override check) rolls back the cancel that ran earlier in the
same call, with no explicit transaction or exception block needed. `sellMembershipCore`'s
manual restore-on-failure code is gone entirely, not just unreached — there is no longer a
failure mode it would ever need to handle. It re-verifies the caller's authorization itself
(mirroring `subscriptions_insert`/`subscriptions_update` exactly, since `SECURITY DEFINER`
bypasses RLS) and re-verifies every superseded term still belongs to this member and is still
live before touching it, raising a distinct error (`P0002`) if a race changed one since the
confirmation screen was shown, rather than silently cancelling fewer terms than the caller was
told would be cancelled. `sellMembershipCore` calls it via `supabase.rpc(...)`, falling back to
the old two-step path (`isMissingFunctionError`, new in `core/db/missing-table.ts`) on a
deployment that hasn't applied `0056` yet.
**A new variant of the "both revokes" trap, caught by verifying rather than assuming**: the
first draft typed the `currency` parameter `char(3)` to match the column, and the revoke/grant
statements named it the same way — but Postgres drops a type *modifier* (the length) from a
function argument's catalog signature, storing it as plain `character`, so the revoke matched no
function at all and silently did nothing (`anon` still came back `true`). Switching the
parameter to plain `text` fixed the signature mismatch; a second, unrelated instance of the
*already-known* both-revokes trap then had to be fixed too (an initial edit reasoned — wrongly —
that only `public` needed revoking here, based on a partial reading of 0038's comment; measured
directly against a local replica: revoking from `public` alone left `anon` still `true`, because
Supabase's default privileges give `anon` its own separate direct grant on function creation,
independent of `PUBLIC` — revoking from both is what actually closes it). Both are now confirmed
with `has_function_privilege()`, not assumed from the SQL.
**Verified against a local PostgreSQL 16 replica** (fresh shim, all 56 migrations applying
cleanly to an empty database): `has_function_privilege('anon', ...)` is `false`,
`'authenticated'` and `'service_role'` are `true`; a normal sell (no overlap) inserts; a sell
that supersedes two correctly-listed overlapping terms cancels both and inserts the new one, all
in one call; a sell whose insert collides with a *third*, un-listed overlapping term fails with
`no_overlapping_terms` — and, critically, the term that call *did* list as superseded is
confirmed still `active` afterward, not `cancelled`, proving the whole call rolled back
together, not just the insert; a stale confirmation (a term already changed since it was last
checked) is refused with `P0002` before any insert is attempted; a cross-organization call is
refused with `42501`. `tsc`, `eslint`, `npm test` (20/20 + 16/16, now exercising the real RPC
path through a new mock in `scripts/lib/fake-supabase.mjs`) and `next build` all clean.
**Not verified**: the live project (no egress from this session) and the `isMissingFunctionError`
fallback path itself.

### What landed, and how each was actually verified

This pass had no network egress to Supabase, so instead of guessing, a **real PostgreSQL 16 was
started locally and the entire migration history was applied to it** against a small
Supabase-shaped shim (the `anon`/`authenticated`/`service_role` roles, an `auth` schema with
`uid()`/`jwt()`, `storage`, the `supabase_realtime` publication, and — deliberately — Supabase's
own `alter default privileges ... grant execute ... to anon, authenticated, service_role`, so
the "both revokes" trap could not be hidden by the shim being more permissive than reality).

**All 50 migrations apply cleanly to an empty database, in order, with zero failures.** Every
behaviour below was then reproduced by impersonating a real owner / branch-scoped staff /
trainer through `set role authenticated` + `request.jwt.claim.sub`, i.e. exactly how Supabase
evaluates RLS.

- **H-8** — `plan_resource_count` (`0044`), a SECURITY DEFINER count scoped to organizations the
  caller belongs to. `countResource` calls it and falls back to the old scoped count when the
  migration is not applied, so a deployment without `0044` is no worse off than today.
  *Verified:* the bug reproduced exactly as reported — with 36 members on Main Branch and 18 on
  Koramangala, a staff session counts **36** through `members_select` while the owner counts
  **54**. Both now get **54** from the function. Branches and staff counts agree too, a
  cross-tenant call raises `42501`, an unknown resource raises `22023`, and `anon` has no
  execute (`has_function_privilege` → false).
- **H-7 / L-9** — `notifications_update` dropped (vestigial since `0024` moved read state into
  `notification_reads`; nothing in the codebase updates a notification row), insert narrowed to
  `created_by = auth.uid()` + owner-or-staff + a branch check, and every notification policy
  retargeted from `public` to `authenticated`. `createNotification`'s `createdBy` is now
  required.
  *Verified:* a staff token's rewrite of an existing notification now touches **0 rows** and no
  UPDATE policy exists at all; forging `created_by` as the owner is refused; writing onto a
  branch they cannot see is refused; a trainer cannot insert at all; a staff member writing a
  genuine notification as themselves still works. All five notification policies report
  `{authenticated}`.
- **M-14** — the encrypted columns move to `payment_gateway_secrets` / `whatsapp_secrets`
  (`0046`), owner-only, and are dropped from the staff-readable rows. Both features read them
  through a small `server/secrets.ts` that falls back to the pre-`0046` columns, so the code is
  correct either side of the rollout (**deploy first, then apply**). `sendPaymentLink` gains the
  owner check the UI already applied — payments UPDATE has been owner-only since `0025`, so a
  staff-run link could never have saved itself.
  *Verified:* no `%encrypted%` column remains on either integration table; a staff `select *`
  returns the row with no ciphertext in it; staff read **0** rows from both secret tables and
  can rewrite **0**; the owner reads **1** of each (so connect/disconnect still work) and so
  does `service_role` (so the webhook still works).
- **M-1** — `attach_invoice_number` (`0047`) allocates and writes in one statement.
  SECURITY DEFINER is load-bearing: since `0025` staff may insert a payment but not update one,
  and an RLS-filtered update returns zero rows rather than an error, so "insert then number"
  would silently leave every staff-recorded cash payment unnumbered. The migration also
  backfills and revokes direct execute on `next_invoice_number` from `authenticated`.
  *Verified:* a staff-recorded payment gets `DG-2026-0001` from the function while that same
  staff session's direct `update ... set invoice_number` touches **0 rows**; a second call
  returns the same number; a pending payment gets `null` and leaves `next_value` at 1; **a
  number allocated inside a transaction that then rolls back is not consumed** — the next real
  allocation reissues `DG-2026-0002`, so the sequence has no hole; a second branch starts its
  own counter at `DG-2026-0001`; another org's owner is refused. The backfill numbered 4
  previously-unnumbered succeeded payments **in `paid_at` order** and left the pending one
  alone. The SQL prefix derivation was diffed against `deriveInvoicePrefix()` across 8 awkward
  gym names (including `24/7 Fitness` → `27F` and `!!!` → `INV`) — identical.
- **M-11** — `reminder_dispatches` (`0048`) is claimed *before* each send, and its unique key
  `(subscription_id, kind, due_date)` is the claim. That makes a repeat run a no-op, which is
  what makes a 3-day catch-up window safe, so a missed day now goes out late instead of never.
  "Today" is resolved per organization from `default_timezone`. Settings gains a Reminder
  activity card (last run + recent failures).
  *Verified:* the second claim for the same reminder is refused by
  `reminder_dispatches_unique`; a different `kind` for the same term is still allowed; an
  invalid kind is refused by the check constraint; the owner reads the trail and staff read
  **0**; **not even the owner can write one** (service-role only, like
  `payment_provider_events`); `prune_reminder_dispatches` is service-role only. Plus 18/18 pure
  date assertions covering the window helper across month/year/leap boundaries, IST local
  midnight resolving to 18:30 UTC the day before, and the digest's weekday selection.
- **M-12** — the webhook's processing half moves into `process-event.ts` so it can be run twice,
  and Razorpay's parser splits into verification and parsing so a stored payload can be read
  back. `unresolved_gateway_events` (`0049`) is a SECURITY DEFINER **summary**, not a select
  policy, so the table keeps no client policies and the raw payload is never handed to a page.
  *Verified:* the owner sees the failed event and not the processed one; the function's
  signature provably returns `(id, provider, event_type, received_at, processing_error,
  attempts)` and **no payload**; staff and another org's owner are both refused with `42501`;
  the raw table still returns **0** rows to the owner and has **no policies at all**.
- **M-9** — already shipped in `c55aabe` (`resetStaffLoginPassword` + `ResetStaffLoginPasswordSheet`,
  owner-only, forces `must_change_password`). Verified by reading it rather than rebuilt.
- **M-8** (pulled forward, same function) — staff temp passwords came from `Math.random()`,
  whose state is recoverable from a few outputs, for a credential that can read a gym's member
  list. Now `crypto.randomInt`, which also removes the modulo bias.
- **M-13** — `transferMemberToBranch`, owner-only. The member and **all their membership terms**
  move; **payments do not**, because money belongs to the branch that collected it.
  *Verified:* an owner moves both; a branch-scoped staff member is **refused by RLS** on the
  subscription update (`subscriptions_update` has no WITH CHECK, so Postgres reuses USING for
  the new row); and an owner's attempt to move a payment's `branch_id` is refused by `0042`'s
  immutability trigger — so "payments stay put" is enforced by the database, not by intent.
- **M-3** — `core/validation/limits.ts` is now the single place bounds live, applied across
  members, plans, branches, subscriptions, payments, settings, staff, onboarding, signup,
  invite-accept, forgot-password and account actions. Money is range-checked after conversion to
  minor units, not just as a string.
  *Verified:* 35/35 assertions, including that a duration of **2,000,000,000 days** — which
  `z.coerce.number().int().positive()` accepted — is now refused, and that passwords cap at 72
  bytes (where bcrypt truncates anyway).
- **M-10** — the weekly owner digest is now real: sent once a week on the gym's own
  `week_start` day, covering the seven days that just ended, to every owner with a real inbox,
  from that gym's own rows. `digest_last_sent_on` (`0050`) stops a second send and is stamped
  only after one that landed. "Payment due reminders" is **hidden, not wired** — this schema has
  no due date to trigger one from, so wiring it would mean inventing the trigger point; the
  column and its round-trip stay.
  *Verified:* both digest states rendered in Chromium at 375/640/900 — no horizontal overflow
  anywhere, card 351px on a phone and capped at 560px above, header label correctly dropped at
  phone width.

`tsc`, `eslint` (0 errors) and `next build` are all clean throughout.

**Not verified, and worth saying plainly:** this environment has no egress to Supabase
(`curl` to the project returns `000`) and no credentials, so nothing here has run against the
**live** database, and no signed-in browser pass was possible. The local Postgres proves the
SQL is correct and the RLS behaves as intended; it does not prove the live project's current
data survives the migrations, and `0046`'s column drops in particular deserve a look at the
real rows first. Nothing was exercised through PostgREST or GoTrue either, so the app's own
round trips (the new RPC calls, the secrets fallback, the retry action) are reasoned from the
code plus the database behaviour above, not clicked through.

## P2 — once P0/P1 are clear

| ID | Title | Status |
| --- | --- | --- |
| M-2 | Rejecting a payment writes the rejecter into `confirmed_by` | `[x]` (`0051`) — dedicated `rejected_by`/`rejected_at` |
| M-5 | Deleted member keeps an active term; restore can fail on the phone index | `[x]` no migration needed |
| M-6 | SMS reminders: no role check, no billing guard, no rate limit | `[x]` no migration needed |
| M-7 | Freeze/unfreeze use UTC `todayIsoDate()` — timezone bug re-entry | `[x]` no migration needed |
| M-8 | Staff temp passwords generated with `Math.random()` | `[x]` pulled forward with M-9 — now `crypto.randomInt` |
| M-15 | All staff can read colleagues' phone/email/username | `[x]` (`0052`) |
| M-17 | Multi-org membership resolved non-deterministically (`.limit(1)`, no order) | `[x]` no migration needed |
| L-1 | Invoice prefix changes if the gym is renamed mid-sequence | `[x]` (`0053`) |
| L-2 | Year in the invoice number is decorative (sequence never resets) | `[x]` (`0053`) |
| L-3 | `payment_provider_events` / `query_perf_events` grow unbounded | `[x]` (`0054`) |
| L-4 | `citext` / `btree_gist` installed in `public` | `[~]` **deliberately not done** — measured, see below |
| L-5 | Four `SECURITY DEFINER` functions executable by `anon` | `[x]` (`0052`) — nine, not four |
| L-6 | Mutable `search_path` on 3 functions | `[x]` (`0055`) |
| L-7 | Failed login clears the email field | `[x]` no migration needed |
| L-8 | Avatar files never deleted | `[~]` **deliberate** — see below; the real question is M-19's |
| L-9 | Notification policies target `public`, not `authenticated` | `[x]` (`0045`) — same edit as H-7 |

**M-2** — `cancelPendingPayment` wrote `confirmed_by`/`confirmed_at` on a *rejected* payment,
the same columns `confirmPayment` writes for an actual confirmation — so a rejected payment's
permanent record (and `audit_log`'s own `after` snapshot, migration `0042`) misattributed the
rejecter as if they had confirmed it. Migration `0051` adds dedicated `rejected_by`/`rejected_at`
columns, same shape as `refunded_by`/`refunded_at` (migration `0023`); `cancelPendingPayment` now
writes those, falling back to the old `confirmed_by`/`confirmed_at` write via
`isMissingColumnError` on a deployment that hasn't applied `0051` yet. Nothing currently *reads*
`confirmed_by` for display (the receipt's "Collected by" line comes from `recorded_by`), so no UI
was showing the wrong value — this was a data-correctness fix, not a visible-bug fix.
`seed-demo-data.mjs` had the identical bug (a `cancelled` UPI seed row got `confirmed_by` set),
fixed the same way. **Verified against real Postgres 16**: all 51 migrations apply cleanly to an
empty database (fresh shim, see the P1 methodology above); as a real owner under RLS, rejecting a
pending payment sets `rejected_by`/`rejected_at` and leaves `confirmed_by`/`confirmed_at` null, and
`audit_log`'s `changed_fields` for that UPDATE reads exactly `{status,rejected_at,rejected_by}`.
`tsc`/`eslint` clean. Not verified: the live project (no egress from this session), and the
`isMissingColumnError` fallback path itself (exercised elsewhere in this codebase, not re-tested
here).

**P2 is code-complete**, with the two `[~]` items closed as judgements rather than code (both
reasoned below, one of them measured). Migrations `0051`–`0055` (plus `0056`, M-18's remaining
half — see the P1 table above) are **applied to the live project**, via a combined script run
2026-09-08 in the Supabase SQL Editor. Confirmed immediately after: every function the
both-revokes checks cover reads `has_function_privilege('anon', ..., 'execute') = false`. (`0051`,
the M-2 fix, came from a parallel session; this pass took it in preference to its own equivalent
rather than shipping two column pairs for one transition.) **Not yet re-verified against live
data**: the per-finding checks below — see AUDIT-HANDOFF.md's "Do this first".

### What landed, and how each was actually verified

Same method as P1: a real **PostgreSQL 16** locally, the whole migration history applied against
the Supabase-shaped shim, and behaviour reproduced by impersonating an owner / branch-scoped
staff / trainer via `set role authenticated` + `request.jwt.claim.sub`. **All 55 migrations
apply cleanly to an empty database.**

- **M-15 — a staff member could read every colleague's phone, email and username.**
  `staff_memberships_select` exposed every row in the org to every member of it, because the
  Roles screen needed the list. RLS is row-level, so "can see the row" meant "can see
  `email`, `phone`, `username` and `must_change_password`", whatever the app chose to select.
  `0052` narrows the policy to **your own row, or any row if you are the owner**, and adds
  `org_staff_directory(uuid)` — a `SECURITY DEFINER` function returning **only**
  `id / user_id / first_name / last_name / role / branch_id`, which is all the app ever needed
  to render "Collected by", a trainer picker or a role headcount. It refuses an organization
  the caller does not belong to (`42501`) rather than returning an empty set, so a bug shows up
  as an error instead of a silently missing name.
  `listStaffDirectory()` (`features/staff/queries.ts`) is the new read; `listStaffMemberships`
  is now documented as owner-only and used only where an owner genuinely needs contact details.
  Four call sites moved over. `displayName()` gained an optional `email`, and a new
  `realName()` returns `null` rather than falling back to an email local part — which also
  stops a login like `Ikik790` printing on a member-facing receipt.
  **Verified**: owner reads 3 rows, staff 1, trainer 1; `org_staff_directory` still returns all
  three names to the trainer; a caller from another tenant is refused with `42501`.
- **L-5 — nine `SECURITY DEFINER` functions were executable by `anon`, not four.** The audit
  found four; re-checking every function with `has_function_privilege()` found nine.
  `0052` revokes `public, anon` and regrants `authenticated, service_role` on all of them —
  both revokes, per the trap recorded above. **Verified**: `has_function_privilege('anon', …)`
  is `false` for all nine afterwards.
- **L-1 / L-2 — the invoice prefix followed the gym's current name, and the year was
  decorative.** Renaming a gym mid-year changed the prefix on every subsequent invoice, and the
  sequence never reset, so `IY-2026-0400` could be issued in 2027. `0053` rewrites
  `next_invoice_number` so the **stored** prefix wins (the upsert increments `next_value` and
  no longer overwrites `prefix`), and `period_key` becomes the year **in the organization's own
  timezone** — the same class of bug as every other date in this app. A seeding step carries a
  legacy `'ALL'` counter into the year row with `greatest(...)`, so numbering continues rather
  than restarting.
  **Verified**: `IY-2026-0001` → `IY-2026-0002`; renaming the gym and passing `NG` still yields
  `IY-2026-0003`; the next year opens `NG-2099-0001`; and a legacy `'ALL'` row sitting at 42
  produces `IY-2026-0043`, not a re-issued `0001`.
- **M-2 was fixed by a parallel session** (`0051`, `rejected_by` / `rejected_at`) while this
  pass was in flight. This pass's own equivalent was dropped in favour of it: one column pair for
  one transition, and theirs carries an `isMissingColumnError` fallback. Detail above.
- **L-3 — two tables grew forever.** `0054` adds `prune_payment_provider_events(p_keep_days)`
  — deliberately only deleting rows with `processed_at is not null`, because an unresolved
  event **is** M-12's surface and must survive retention — and `run_retention()`, which returns
  a jsonb of all five prune counts. The reminder cron calls it after the sends, inside its own
  try/catch, and reports the result in its JSON body, so retention failing can never stop
  reminders going out. Both are `service_role` only.
- **M-5 — restoring a deleted member could fail on the phone index.** `members_org_phone_uq` is
  partial (`where deleted_at is null`), so if someone else was added with that number while the
  member was deleted, restore failed with a raw `23505`. `restoreMember` now pre-checks who
  holds the number and says so by name; the `23505` path is handled with a human message rather
  than a Postgres string. **Verified** by reproducing the real constraint violation locally and
  confirming the pre-check names the right member.
- **M-17 — `getSessionContext` resolved a multi-org membership with `.limit(1)` and no
  `order by`.** Postgres is free to return either row, so the same user could land in a
  different organization between requests. Now ordered by `created_at` ascending — the oldest
  membership wins, deterministically. (Single-org is still the app's assumption; this makes the
  assumption *stable* rather than lucky.)
- **M-6 — `sendRenewalReminderSms` had no role check, no billing guard and no rate limit**,
  unlike every other action beside it: a trainer could send, a read-only gym could send, and
  nothing bounded how many. All three added, using the same helpers the rest of the app uses
  (`billingWriteError`, the shared `checkRateLimit`, 30/minute per org).
- **M-7 — freeze/unfreeze used UTC `todayIsoDate()`**, re-entering the exact bug P0.1 fixed
  everywhere else: between 00:00 and 05:30 IST a freeze would be dated yesterday. Both now
  resolve today in the branch's own timezone, falling back to the organization's.
- **L-6 — the last two functions with a mutable `search_path`.** `0036` pinned both invoice
  allocators, which is why this was recorded as partial. Re-scanning every function's *latest*
  definition left exactly two, both trigger functions, both `SECURITY INVOKER`:
  `app.set_updated_at` and `app.payments_money_is_immutable`. Neither is an escalation hole —
  an invoker function already runs with the caller's own rights — but they are pinned in `0055`
  anyway, because one unpinned function is how the next `SECURITY DEFINER` one gets written
  unpinned by copy-paste, and because clearing the linter's last
  `function_search_path_mutable` warnings is what makes a real one visible.
  **Verified**: excluding extension-owned functions, **zero** project functions in `public` or
  `app` are left with a mutable `search_path`; the `updated_at` trigger still stamps on update,
  and the payment-immutability trigger still refuses an amount rewrite after redefinition.
- **L-7 — a failed login cleared the email field**, so every retry meant retyping it.
  `SignInState` now carries the submitted email back and the form re-renders with it.

### L-4 — deliberately not done, and the reason is measured

`citext` and `btree_gist` are installed in `public`. Moving them to a dedicated `extensions`
schema is the textbook fix, so it was **tested on the local replica rather than assumed**:

```
alter extension citext set schema extensions;      -- succeeds
select … slug type → extensions.citext             -- existing column follows the type
insert overlapping term → ERROR: no_overlapping_terms  -- btree_gist still enforcing
create table probe_citext (v citext);              -- ERROR: type "citext" does not exist
```

So the move is safe for everything that already exists, and breaks every **future** unqualified
`citext` DDL — including migrations already in this repo's own style. Making it safe means
putting `extensions` on the database's `search_path`, which re-creates the shadowing exposure
the move was for. The upside here is small: both extensions are trusted, first-party, and the
tables using them are RLS-forced. **Not worth doing to a live database with four tenants for a
linter warning**; if it is ever done, it needs the `search_path` change and a sweep of every
migration for unqualified `citext`.

### L-8 — deliberate, and the open question belongs to M-19

Avatar files are not deleted when a member is deleted. That is already documented as a decision
rather than an oversight: member deletion is a **soft** delete, restore is a real feature, and a
restored member is supposed to keep their photo. There is **no hard-delete path anywhere in this
app**, so there is nothing to hang a cleanup on. Building one would mean inventing a
member-photo retention rule — how long a deleted member's image is kept, and on what basis —
which is a privacy/DPDP decision belonging with **M-19** (terms and privacy policy), not a code
fix to slip in here. Recorded and left; the storage cost of an avatar per deleted member is not
what is at stake.

### Not verified for P2, and worth saying plainly

Same limits as P1: **no egress to Supabase and no credentials**, so nothing here ran against
the live database and there was **no signed-in browser pass**. The local Postgres proves the SQL
and the RLS behave as intended; it does not prove the live project's current rows survive the
migrations, and `0053`'s `document_sequences` seeding in particular deserves a look at the real
counters first — the legacy-`'ALL'`-row case was reproduced synthetically, not against live
data. Nothing went through PostgREST or GoTrue, so the app's own round trips (the new
`org_staff_directory` RPC, the restore pre-check, the retention call in the cron route, the
login email round-trip) are reasoned from the code plus the database behaviour above, not
clicked through.

**M-5 also had a second, independent half a parallel session found and fixed.**
`countActiveSubscriptionsByPlan` (the Plans screen's "N members on this plan" line and
share-of-members bar) counted `member_subscriptions` rows with no join back to `members` at
all — so a soft-deleted member's still-`active` term (never cancelled on delete, by design —
see P0.4) kept inflating that plan's usage count forever. The same P0.1 bug shape
(row-counting instead of member-counting, with no `deleted_at` filter) in a query P0.1 never
touched. Fixed with the same `members!inner(deleted_at)` embed P0.1 established for the
dashboard tiles. **Verified against real Postgres 16** (same method as above): the old
row-counting query returned **1** (the leaked deleted-member term) where the new member-joined
query correctly returned **0**, on seeded data. `tsc`/`eslint` clean; not verified against the
live project (no egress).

---

## Needs the owner, not a code change

- **M-16** — Supabase Dashboard → Authentication → enable leaked-password protection and
  raise the minimum password length.
- **M-19** — terms and privacy policy need drafting (and probably legal review) before
  charging Indian gyms for member-data processing under the DPDP Act.
- **L-4** — if the extensions are ever moved out of `public`, it needs a database `search_path`
  change and a sweep of every migration for unqualified `citext`. Measured, see P2 above.
- **L-8** — a retention rule for deleted members' avatar files is a privacy decision, not a
  code fix; it belongs with M-19.
- **Re-check the "JWT issued at future" error group** in Vercel after a few days of traffic.
  The retry fix (`73ee05f`) shipped after the last occurrence, so it is plausibly resolved
  but has not been observed working in production.

## Verified working — do not re-litigate

Tenant isolation (cross-org and cross-branch, all three roles), staff self-promotion,
staff confirming payments, staff archiving plans, a gym extending its own billing period,
trainer financial access, dashboard tile arithmetic, referential integrity in current live
data, cascade-delete safety, archived plans on new sales, and report-export authorization
were all tested and all hold. See §07 of the report.
