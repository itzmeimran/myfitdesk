# MyFitDesk — end-to-end functional audit

**Date:** 2026-09-09 · **Branch:** `claude/e2e-product-audit-sxhrtk`

## How this was tested

This environment has **no network egress** (Supabase, Meta, Resend, Razorpay and MSG91 are all
unreachable — `curl` to the project returns `000`, the proxy denies CONNECT), and there is no
`.env.local` with real credentials. Testing "against the live project" was therefore impossible.
Rather than fall back to `tsc`/`eslint`/`next build` — which this project's own history shows
repeatedly passing over real runtime bugs — a **full local stack** was stood up:

| Layer | What was used | Fidelity |
| --- | --- | --- |
| Database | **Real PostgreSQL 16.13**, all **56 migrations** applied to an empty DB against a Supabase-shaped shim (roles `anon`/`authenticated`/`service_role`, `auth.uid()`/`auth.jwt()`, `storage`, the realtime publication, and Supabase's own permissive `alter default privileges`) | Real SQL, real RLS, real constraints, real triggers |
| API | A **stand-in Supabase** written for this audit: GoTrue-shaped auth with a real **ES256-signed JWKS**, and a PostgREST translator (filters, embeds, `!inner`/`!left`, `or`, `order`, `range`, `count=exact`, `Prefer`, `rpc/`) that executes against the real Postgres **inside a transaction with `set local role` + `request.jwt.claims`**, so RLS genuinely applies per request | High — RLS, constraints and RPCs are real |
| App | The **real Next.js app**, `next build` + `next start` (not `next dev`, whose Server-Components HMR fetch cache serves stale responses and hides fixture changes) | Real |
| Browser | **Chromium via Playwright**, real clicks, real forms, real navigation | Real |

**Assertions are made against the database, not the DOM**, wherever a write is involved — a
passing selector is not evidence that a row was written, and an unfound selector is not evidence
that validation worked. Two early "failures" in this log were exactly that and were corrected
after tracing to ground truth rather than reported as bugs.

**What this cannot cover** (stated plainly rather than glossed): Supabase Realtime (the stand-in
serves no WebSocket, so live badge/list updates are untested here), real email/SMS/WhatsApp
delivery, real Razorpay checkout, Supabase Storage object bytes, and anything depending on the
live project's own data or dashboard configuration.

---

## Test log

Legend — **Sev**: severity of the issue found (blank when the test passed).

### 0. Baseline

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 0.1 | Build | `tsc --noEmit` | No type errors | Clean | PASS | |
| 0.2 | Build | `eslint .` | No errors | 0 errors, 4 `no-img-element` warnings | PASS | |
| 0.3 | Build | `next build` | Succeeds | Clean, 33 routes | PASS | |
| 0.4 | Unit | `npm test` (renewal + payment-flow) | All pass | 20/20 + 16/16 | PASS | |
| 0.5 | Schema | All 56 migrations apply to an empty DB in order | Clean | Clean, 28 public tables | PASS | |

### 1. Authentication & onboarding

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 1.1 | Signup | Password confirmation mismatch | Submission prevented | Submit button disabled while the two differ | PASS | |
| 1.2 | Signup | Password of 3 chars | Rejected | Blocked | PASS | |
| 1.3 | Signup | Malformed email (`not-an-email`) | Blocked | Blocked by field validation | PASS | |
| 1.4 | Signup | Happy path | Account created, proceeds | Lands on `/onboarding/finish` | PASS | |
| 1.5 | Signup | Duplicate email, clean session | Clear "already registered" message, no second org | Rejected with a clear message | PASS | |
| 1.6 | Signup | Signed-in user opens `/signup` | Not allowed to create a second org | Redirected to onboarding | PASS | |
| 1.7 | Onboarding | Finish setup (`complete_gym_signup` RPC) | Org + gym + branch + owner membership in one transaction | All four created; owner named "Imran Khan" | PASS | |
| 1.8 | Billing | New org gets a 14-day trial (`after insert` trigger) | `trialing`, ends signup + 14d | `trialing`, ends 2026-09-23 (signup 09-09), `grace_days=7` | PASS | |
| 1.9 | Onboarding | Package step with no gateway configured | Honest "not set up" state, trial still usable | "Online payment isn't set up yet" + continue-on-trial link | PASS | |
| 1.10 | Login | Valid credentials | Session established, lands in app | PASS | PASS | |

### 2. Route availability (owner session)

All 13 dashboard routes returned **200**, rendered real content, and raised **no application console
errors**: `/dashboard`, `/members`, `/members/deleted`, `/payments`, `/payments?dues=1`, `/plans`,
`/branches`, `/staff`, `/settings`, `/reports`, `/billing`, `/notifications`, `/audit-log`.
(The only console noise was the stand-in not serving Realtime WebSockets — an environment artifact.)

### 3. Plans

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1 | Plans | Empty state | Honest empty state, no fabricated plans | "No active plans / Create a new plan to get started." | PASS | |
| 3.2 | Plans | Duration = 0 days | Rejected, no row | Blocked; `membership_plans` unchanged | PASS | |
| 3.3 | Plans | Negative price (−500) | Rejected, no row | "That doesn't look like a valid price."; no row | PASS | |
| 3.4 | Plans | Price above `RANGE.amountMinor` max | Rejected, no row | Rejected; no row | PASS | |
| 3.5 | Plans | Empty name | Rejected, no row | Rejected; no row | PASS | |
| 3.6 | Plans | Create Monthly (30d, ₹2,800) and Yearly (365d, ₹12,000) | Both created and listed | Both created, shown with price + duration + usage bar | PASS | |

### 4. Add-member wizard, memberships, payments

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 4.1 | Members | Empty state | Honest empty state | "No members yet / Add the first member above." | PASS | |
| 4.2 | Members | Mobile number of 5 digits | Rejected, no member row | "That doesn't look like a valid mobile number."; no row | PASS | |
| 4.3 | Members | Valid mobile | Stored E.164 | `9811100001` → `+919811100001` | PASS | |
| 4.4 | Wizard | Cash sale end-to-end | member + subscription + payment, all linked | All three created; payment linked to subscription | PASS | |
| 4.5 | Payments | Cash posts immediately | `succeeded` | `succeeded` | PASS | |
| 4.6 | Memberships | 30-day term is inclusive of start | end = start + 29d | 9 Sept → 8 Oct 2026 | PASS | |
| 4.7 | Invoicing | Invoice allocated on a succeeded payment | Non-null, branch-prefixed, year-keyed | `IY-2026-0001` | PASS | |
| 4.8 | Payments | UPI sale | `pending_confirmation`, **no** invoice number | `pending_confirmation`, `invoice_number` null | PASS | |
| 4.9 | Wizard | "Pay later" | Membership created, **no** payment row | Subscription created, zero payments | PASS | |
| 4.10 | Wizard | Joining fee ₹1,500 | Collected 2,800+1,500; membership price stays 2,800 | payment `430000`, `agreed_price_minor` `280000` | PASS | |
| 4.11 | Payments | Collected tile counts succeeded only | ₹7,100 collected / ₹2,800 pending | Exactly that | PASS | |
| 4.12 | Payments | "Chase dues" filter (`?dues=1`) | Only pending rows | Only the pending UPI row; cash rows excluded | PASS | |
| 4.13 | Receipt | Pending-payment receipt sheet | Real stored fields only | Member, mobile, branch, method, "Collected by", pending pill; **no** invoice number (correct — none allocated) | PASS | |
| 4.14 | Payments | Owner confirms pending UPI | → `succeeded`, `confirmed_by`/`at` set, invoice allocated | `succeeded`, `IY-2026-0003`, confirmed_by set, **`rejected_by` untouched** (audit M-2) | PASS | |
| 4.15 | Payments | Rapid double-click on Confirm | No double allocation / no duplicate invoice | Second click blocked by the pending state; one invoice | PASS | |
| 4.16 | Invoicing | Sequence integrity | Unique, sequential per branch | `IY-2026-0001/0002/0003`, no duplicates, no gaps | PASS | |
| 4.17 | Payments | Totals refresh after confirm | Collected ₹9,900 / Pending ₹0 | Exactly that | PASS | |
| 4.18 | Email | Sends with SMTP unconfigured | Logged as failed with a human message, never crashes the flow | `membership_created` / `payment_receipt` rows `failed`, "Couldn't send this email right now." | PASS | |
| 4.19 | Audit log | Money + membership writes are audited | INSERT/UPDATE rows captured | 9 rows across `payments` / `member_subscriptions` | PASS | |

### 5. Renewals (the Member → Membership → Payment → Renewal rework)

Exercised against a real member with a live term, in the browser, with every
result checked in Postgres (`no_overlapping_terms` is a real exclusion constraint here).

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 5.1 | Renewal form | Preview for a member with a live term | Chains from the end date, does not restart today | "9 Oct 2026 – 7 Nov 2026 · Starts the day after 8 Oct 2026, so nothing they have already paid for is lost" | PASS | |
| 5.2 | Renewal | Cash renewal over a LIVE term | New chained term; original untouched | 2 terms; original still `active` | PASS | |
| 5.3 | Renewal | Placement respects days reserved by a **pending** payment | Chains after the pending intent's window | Pending intent held 9 Oct–7 Nov, so the new term started **8 Nov** | PASS | |
| 5.4 | Renewal | Repeat renewals stack | Onto the LAST end date, not the current one | 8 Dec 2026 – 6 Jan 2027 (crosses the year boundary correctly) | PASS | |
| 5.5 | Renewal | UPI renewal (money not yet landed) | Creates **no** term; parks the intent on the payment row | 0 new terms; `renewal_plan_id/_name/_start_date/_duration_days` set | PASS | |
| 5.6 | Renewal | Confirming that UPI payment | Materialises exactly one term, at the dates shown | 1 new term at 9 Oct–7 Nov (as promised), payment linked, intent cleared, `IY-2026-0006` | PASS | |
| 5.7 | Memberships | Term integrity after all of the above | No overlapping live terms, no gaps | 4 contiguous terms: 9 Sep–8 Oct, 9 Oct–7 Nov, 8 Nov–7 Dec, 8 Dec–6 Jan; 0 overlapping pairs | PASS | |
| 5.8 | Payments | Duplicate-payment challenge (audit M-4) | Same member+amount+method within minutes is challenged | "THIS MAY ALREADY HAVE BEEN RECORDED"; override gated behind an explicit acknowledgement checkbox | PASS | |
| 5.9 | Payments | Each renewal records its own linked payment | Linked to its term and invoiced | All succeeded renewal payments linked + invoiced | PASS | |

### 6. Membership lifecycle & refunds

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 6.1 | Memberships | Freeze | `frozen` + `frozen_at` | Both set; member detail shows FROZEN | PASS | |
| 6.2 | Memberships | Unfreeze | Back to `active` | `active`, end date intact | PASS | |
| 6.3 | Refunds | Refund a succeeded payment | `refunded` + `refunded_at`; invoice number retained | Exactly that | PASS | |
| 6.4 | Refunds | "Refund and cancel" | Also cancels the membership that payment funded | Subscription `cancelled` | PASS | |
| 6.5 | Refunds | Effect on Collected | Refund leaves the succeeded total | Collected ₹14,000, excludes the refunded ₹4,300 | PASS | |

### 7. Roles, authorization and RLS

Probed **both** through the UI and directly against the API with each role's own JWT — a UI check
alone cannot show whether the database would have refused the request.

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 7.1 | Roles | Owner creates a staff username/password login | Row created, branch-scoped, `must_change_password` | role=staff, branch set, temp password shown once | PASS | |
| 7.2 | Roles | Owner creates a trainer login | role=trainer | PASS | PASS | |
| 7.3 | Roles | Required branch not chosen | Submission blocked | Form invalid on `branchId`; nothing written | PASS | |
| 7.4 | Auth | Staff first sign-in | Forced password change | Redirected to set-password | PASS | |
| 7.5 | Authz | **Staff session resolves its own membership** (audit P0.2) | Shows Staff, not Owner | "Sam Desk · Staff"; no revenue card | PASS | |
| 7.6 | Authz | Owner-only nav hidden from staff | No Reports / Subscription / Activity | Hidden | PASS | |
| 7.7 | Authz | Staff direct-navigates to `/dashboard/reports`, `/billing`, `/audit-log` | Blocked/redirected, not merely hidden | All three blocked | PASS | |
| 7.8 | RLS | Owner reads all payments | 6 of 6 | 6 | PASS | |
| 7.9 | RLS | **Staff reads only payments they recorded** (0025) | 0 of the owner's 6 | **0** | PASS | |
| 7.10 | RLS | Trainer reads no payments | 0 | **0** | PASS | |
| 7.11 | RLS | Staff reads colleagues' rows in `staff_memberships` (M-15 / 0052) | Own row only | 1 row (own) | PASS | |
| 7.12 | RLS | `org_staff_directory` | Names + roles only, never contact details | 3 people; no email/phone/username in the result | PASS | |
| 7.13 | RLS | Staff reads `payment_gateway_secrets` / `whatsapp_secrets` (M-14 / 0046) | Nothing | 0 rows each | PASS | |
| 7.14 | RLS | Anonymous key reads members / payments | Nothing | 0 / 0 | PASS | |
| 7.15 | RLS | Staff records a payment as **another** user (`recorded_by` spoof) | Refused | `42501` row-level security violation | PASS | |

### 8. Multi-tenancy (second gym, "Pulse Fitness")

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 8.1 | Tenancy | Second gym signs up independently | 2 organizations | Iron Yard + Pulse Fitness | PASS | |
| 8.2 | Tenancy | Org B owner reads org A's members / payments / plans | Nothing | 0 / 0 / 0 | PASS | |
| 8.3 | Tenancy | Org A owner unaffected | Still sees own 4 members | 4 | PASS | |
| 8.4 | Tenancy | Org B owner inserts a member into org A's branch | Refused | `42501` | PASS | |
| 8.5 | Tenancy | `org_staff_directory` for another org | **Raises**, not an empty list | `42501 "not a member of that organization"` | PASS | |

### 9. Branches & branch scoping

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 9.1 | Branches | Owner creates a second branch | Created (org on trial, so no package cap applies) | Main Branch + Koramangala | PASS | |
| 9.2 | Branches | New branch's Overview | Genuinely scoped, not shared state | Active 0 / Total 0 while Main Branch still shows real numbers | PASS | |
| 9.3 | Branches | Members list under `?branch=` | Scoped | Main Branch members absent | PASS | |
| 9.4 | Branches | Forged / unknown `?branch=` id | Safe fallback, no crash, no leak | Renders normally against a branch the caller owns | PASS | |
| 9.5 | Branches | `?branch=` pointing at **another org's** branch | Never renders the other tenant's data | Falls back; no Pulse Fitness data shown | PASS | |

### 10. Members: search, edit, delete, restore

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 10.1 | Members | Search by name (debounced, no Enter) | Filters live | Only the matching member | PASS | |
| 10.2 | Members | Search with no matches | Honest empty state | Shown | PASS | |
| 10.3 | Members | Search by phone number | Finds the member | Found | PASS | |
| 10.4 | Members | Edit with an invalid phone | Rejected, nothing saved | Rejected | PASS | |
| 10.5 | Members | Edit name + phone | Saved, phone normalized | `Sanaa` / `+919811100044` | PASS | |
| 10.6 | Members | Edit to a phone another member holds | Clear rejection, not a raw DB error | "A member with this phone number already exists." | PASS | |
| 10.7 | Members | Delete | **Soft** delete (`deleted_at`, status `left`) | Confirmed | PASS | |
| 10.8 | Members | Delete preserves payment history (audit P0.4) | Payments untouched | Payments retained | PASS | |
| 10.9 | Members | Deleted member disappears from the active list | Not listed | Confirmed | PASS | |
| 10.10 | Dashboard | Tiles exclude soft-deleted members (audit P0.1) | Total matches non-deleted count | Tile 3 = DB 3 | PASS | |
| 10.11 | Members | Restore a deleted member | `deleted_at` cleared | Restored | PASS | |

### 11. Settings

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 11.1 | Settings | Gym profile required fields | Enforced | `contactEmail` / `address` / `state` / `city` / `postalCode` all enforced | PASS | |
| 11.2 | Settings | Invalid contact number (`0000000000`) | Rejected server-side | "That doesn't look like a valid mobile number." | PASS | |
| 11.3 | Settings | Save gym profile | Persisted; phone → E.164 (audit P3.6) | `+919812345678`, Bengaluru / Karnataka / 560001 | PASS | |
| 11.4 | Settings | State list (audit P4.6) | All 36 states + UTs | All present | PASS | |
| 11.5 | Settings | Free-text city outside the curated list | Accepted | Saved | PASS | |
| 11.6 | Settings | Update owner name | Persisted and propagated | Dashboard greeting + sidebar updated | PASS | |

---

## Bugs found and fixed

### BUG-1 — Username field's `pattern` was an invalid regex, so the constraint was silently dropped (Medium)

**Where:** `src/app/dashboard/staff/CreateStaffLoginForm.tsx:89`, rule owned by `src/core/auth/staff-login.ts`.

**Found:** Chromium logged, on every render of the Roles screen:
`Pattern attribute value [a-zA-Z0-9._-]{3,32} is not a valid regular expression: Invalid character in character class`.

**Why it happened:** an HTML `pattern` attribute is compiled with the RegExp **`v` flag**, which — unlike
`u` — rejects an unescaped literal `-` at the end of a character class. Verified directly:
`new RegExp('[a-zA-Z0-9._-]{3,32}','v')` throws while the `u` version compiles. An invalid pattern is
not a validation failure the user sees — **the browser discards the constraint entirely**, so the field
accepted anything, and every page view logged a SyntaxError.

Worse, even had it compiled it disagreed with the server: it allowed uppercase and a leading/trailing
dot, while `isValidUsername` requires `^[a-z0-9](?:[a-z0-9._-]{1,30}[a-z0-9])?$`.

**Not a security hole** — the server-side zod + `isValidUsername` check still ran.

**Fix:** exported `USERNAME_INPUT_PATTERN` (hyphen escaped, `v`-safe) and `USERNAME_RULE_HINT` from
`staff-login.ts` next to the regex they mirror, so the input and the server cannot drift, and used them
in the form. The pattern is spelled out as 3-32 characters rather than reusing the regex's optional
group, so it matches the server's *effective* rule (the schema's `.min(3)` applied on top of the regex)
rather than the 1-character minimum the regex alone allows.

**Verified:** no console error on the Roles screen, and client validity now agrees with the server on
every case tested — `ab`, `Sam`, `a`, `.abc` rejected; `sam`, `sam.desk-1`, `samdesk2` accepted — with
staff-login creation still working end to end.

### BUG-2 — A rejected save silently discarded what the user had typed (High)

**Where:** every form built on `useActionState` with uncontrolled (`defaultValue`) inputs. Confirmed by
measurement in Edit Member and the Settings gym profile; the same mechanism applies to the others fixed.

**Found:** in Edit Member, typing a new name **and** a bad phone, submitting, then correcting only the
phone saved the **old** name — the name edit was thrown away with no indication. Measured: field value
`"Sanaa"` before submit, `"Sana"` after the error.

**Why it happened:** React resets uncontrolled fields once a form Action completes. The phone kept its
value only because `PhoneInputIN` is controlled; every `defaultValue` field reverted. In the gym profile
this lost **address, contact email and opening/closing hours** in one go, while the controlled
city/postal-code fields survived — so the form looked half-populated rather than obviously reset.

**Fix:** each action now echoes its submission back in `state.values`, and each input re-keys on it —
the pattern the login form already used for `state.email` (audit L-7). Applied to: Edit Member, Settings
gym profile, Edit Plan, Finish-signup (onboarding), Create staff login, Invite staff, Owner name.

**A defect in the first version of this fix, caught before finishing:** `firstName` and `lastName` are
adjacent keyed siblings that both keyed on `""`, so React saw **duplicate keys** and mis-reconciled them
into two live `firstName` inputs. Every key is now prefixed with its field name, unique by construction.

**Verified:** typed values survive a rejection in Edit Member, gym profile (7 fields) and Edit Plan;
correcting only the bad field then saves *all* edits; exactly one input per field after a rejection.

### BUG-3 — Reports: "Renewals 0 · ₹8,400.00 collected" read as a contradiction (Medium)

**Where:** `src/app/dashboard/reports/page.tsx` (the New memberships / Renewals cards).

**Found:** with three renewals sold and paid in September for terms starting Oct/Nov/Dec, the Renewals
card showed the count **0** with the hint **"Started in this period · ₹8,400.00 collected."**

**Traced, not assumed:** the two numbers deliberately measure different things — the count comes from
`fetchTermsStartedInPeriod` (terms that *started* in the window, cancelled ones excluded, which is why
"New memberships" correctly read 3 and not 4) while the money comes from payments *paid* in the window,
split new-vs-renewal by whether the term is the member's first. Both are individually correct.

The defect is the **presentation**: one hint sentence spans both, implying the ₹8,400 belongs to the
zero counted renewals. And this is not an edge case — the renewal design deliberately encourages paying
ahead (renewals chain onto the end of a live term), so a period routinely collects renewal money for
terms that begin later.

**Fix:** reworded both hints to say which is which ("Started in this period. ₹8,400.00 collected from
renewals, whenever they start."), with a comment recording why the two differ. **No computed figure was
changed** — whether a renewal should be *counted* by payment date instead of start date is a reporting
definition, i.e. the owner's call, not something to change unilaterally mid-audit.

The PDF ("Memberships started in this period: 3 new, 0 renewed") and CSV already stated it unambiguously
and were left alone.

### BUG-4 — Plan-limit message read "allows up to 1 branches" (Low)

**Where:** `src/features/billing/limits.ts`.

**Found:** hitting the branch cap on the Starter tier showed "Your package allows up to **1 branches**."

**Why it matters more than a typo usually would:** the Starter tier's branch cap is exactly **1**, so
this is not a rare edge case — it is what *every* Starter customer sees, on the prompt asking them to
pay for an upgrade.

**Fix:** `RESOURCE_LABEL` now carries singular and plural forms and the message picks by count.
**Verified:** now reads "Your package allows up to 1 branch."

---

## Sections 12–16: reports, notifications, resilience, billing

| # | Feature | Scenario | Expected | Actual | Result | Sev |
| --- | --- | --- | --- | --- | --- | --- |
| 12.1 | Reports | Net revenue vs refunds (audit H-3) | Refunds not silently netted away | "NET REVENUE ₹14,000.00 · ₹18,300.00 collected less ₹4,300.00 refunded" — matches DB exactly | PASS | |
| 12.2 | Reports | New-vs-renewal split | New = member's first term | 3 new (correctly excludes the cancelled term), 0 renewals started in-period | PASS | |
| 12.3 | Reports | Zero previous period | No division by zero / "+100%" | "Nothing recorded in August 2026, so there is no change to compare." | PASS | |
| 12.4 | Reports | Horizontal overflow at 375px | None | doc 375 = viewport 375 | PASS | |
| 12.5 | Reports | CSV export | Downloads; contains no database identifiers | Downloaded; no UUIDs; carries the "not profit" note | PASS | |
| 13.1 | Notifications | Feed content | Real events only | Member/membership/payment events | PASS | |
| 13.2 | Notifications | Mark all read | Owner unread → 0 | 19 → 0 | PASS | |
| 13.3 | Notifications | **Read state is per user** (audit P0.3) | Staff unaffected by the owner reading | Owner 0, **staff still 19** | PASS | |
| 13.4 | Audit log | Activity screen | Real audited changes with actor + field counts | Rows with correct actor names; a direct SQL change with no actor renders as "System" | PASS | |
| 14.1 | Auth | Unauthenticated access to 5 dashboard routes | Redirect to `/login` | All 5 redirected | PASS | |
| 14.2 | Resilience | Reload mid-wizard (step 1 not submitted) | Nothing written | No member created; page renders | PASS | |
| 14.3 | Resilience | Reload **between** wizard steps | Member persisted, no orphan subscription, recoverable | Member listed as "No plan"; no subscription row | PASS | |
| 14.4 | Navigation | Browser Back / Forward | Correct screen and data both ways | Correct | PASS | |
| 14.5 | Navigation | Back preserves `?branch=` scope | Stays on the second branch | Scope preserved; no Main Branch data | PASS | |
| 14.6 | Resilience | Payments query returns **500** | Error boundary, not a white screen (audit H-1) | "Something went wrong here — Your gym's data is safe, nothing was changed" + a reference id | PASS | |
| 14.7 | Resilience | Payment **insert** returns 500 | Clear error; nothing written | "Couldn't record this payment: …"; payments 6 → 6 | PASS | |
| 14.8 | Resilience | Rapid triple-click on Record payment | At most one row | Second click blocked by the disabled state; exactly 1 row | PASS | |
| 15.1 | Billing limits | Branch cap (Starter allows 1, org has 2) | Refused with an explanation | "Your package allows up to 1 branch. Upgrade under Subscription to add more."; no branch created | PASS | |
| 15.2 | Billing limits | Staff cap (Starter allows 3, org has 3) | Refused | No new staff row | PASS | |
| 15.3 | Billing | Lapsed package | Read-only, explained | "Your package has expired. You can still see everything, but adding members, taking payments and other changes are paused until you renew." + Renew now | PASS | |
| 15.4 | Billing | Write attempted while read-only | Blocked **server-side**, not just hidden | No member created | PASS | |
| 15.5 | Billing | Reading while read-only | Still fully readable | Payments/members render | PASS | |

---

## Unused / unnecessary functionality found

**Nothing in this section was removed.** Most of it turned out to be deliberate and already documented
in code; the genuinely-removable items are called out as such with their impact.

### A. Deliberate and documented — leave alone

| Item | Where | What it does | Recommendation |
| --- | --- | --- | --- |
| `ENROLLMENT_WELCOME_EMAIL_ENABLED = false` | `features/members/actions.ts:38` | Hard-off flag that suppresses the `welcome_member` email on member creation. Confirmed by test: creating a member with an email logs `membership_created` and `payment_receipt` but never `welcome_member`. | **Keep.** A deliberate pause with a one-line switch and a comment saying so (commit `fbe0af4`). Removing it would delete a working template and its trigger. |
| `sendWhatsAppMessage()` | `features/whatsapp/messaging-service.ts` | Complete send path; **no caller anywhere**. | **Keep.** Explicitly by design — the sending primitive exists ahead of any scheduled trigger, so triggers are not hard-coded before the infrastructure exists. |
| `WhatsAppSettingsCard`, `PaymentGatewaySettingsCard` + their queries | `features/whatsapp/`, `features/payment-gateway/` | Fully implemented, **rendered nowhere**. | **Keep.** `dashboard/settings/page.tsx` carries a comment explaining they are temporarily hidden until WhatsApp clears Meta App Review and gyms have their own Razorpay keys, with instructions to re-enable. |
| `defaultChannel` (hidden input + column), `payment_due_reminders_enabled` | `ReminderPreferencesForm.tsx:37`, `notification_preferences` | Hidden inputs that carry existing values through so a save doesn't silently clear them. `default_channel` has **0** readers outside Settings. | **Keep as-is.** Deliberate and commented. `payment_due_reminders_enabled` is correctly hidden because this schema has no due date to trigger from. If the channel picker is never coming back, the column and prop could be dropped later — but only as a deliberate schema change, not incidental cleanup. |
| `getPerfOverview()`, `readSpans()`, `groupByQuery/ByRequest`, `perfSourceLabel` | `core/perf/` | The read side of the query-performance tracer. No UI consumes it. | **Keep.** The instrumentation is live and writing; the dashboard was explicitly deferred to a later pass. |
| 6 `*ReferenceTemplate()` email functions | `features/email/templates.ts` | Render HTML for pasting into Supabase's own Auth Email Templates editor; never called by app code. | **Keep.** They are the source for `npm run templates:auth-email`, and two are live fallbacks when Resend SMTP is unset. |
| `notifications.read_at` | migration `0016`, superseded by `0024` | Unused by the current read path (`notification_reads` holds per-user state). | **Keep.** Deliberately retained so an older still-deployed build can't break mid-rollout. |
| `rate_limits`, `platform_document_sequences` | schema | Never named in `src/`. | **Keep — not dead.** Both are reached only through `SECURITY DEFINER` RPCs (`consume_rate_limit`, `next_platform_invoice_number`). Direct table access is deliberately impossible. |
| `paymentSuccessfulEmail`, `paymentFailedEmail`, `gymOwnerNotificationEmail` | `features/email/templates.ts` | Built, never sent. | **Keep.** Same reasoning as `sendWhatsAppMessage` — no scheduled job exists yet, and this schema has no payment-failure state. |

### B. Genuinely unused — safe to remove, low value either way

| Item | Where | Finding | Safe to remove? | Recommendation |
| --- | --- | --- | --- | --- |
| `getUnreadNotificationCount()` | `features/notifications/actions.ts:69` | **Superseded duplicate.** The app counts unread via `countUnreadNotifications()` in `queries.ts` (used by `dashboard/layout.tsx`). This one has no caller and no internal use. | Yes | Remove, or the two counters will drift — they are two implementations of the same question. |
| `markNotificationRead(id)` | `features/notifications/actions.ts:128` | No caller. Only `markAllNotificationsRead` is wired (to the Notifications page form). Individual rows are not markable. | Yes | Remove, **or** wire it — marking one notification read is a reasonable feature that is 90% built. |
| `canWriteMembers(role)` | `core/auth/permissions.ts:37` | No caller. Actions enforce this inline instead (`ctx.role === "trainer"` in `updateMember`). | Yes | Prefer **using** it at those call sites: a permission helper that exists but isn't the enforcement point is how the two drift apart. |
| `getMemberAvatarUrls()` | `core/storage/avatar-storage.ts:114` | No caller — and its own doc comment says it exists so "every list query" doesn't hand-roll its own `Promise.all`. `listMembersWithStatus` hand-rolls it anyway. | Yes | Either use it in `features/members/queries.ts` or delete it; today it is a comment that contradicts the code. |
| Unnecessary `export`s | `tallyMembership`, `isLiveTerm`, `isLapsedTerm`, `granularityFor`, `rangeLengthDays`, `isValidIsoDate`, `formatRangeLabel`, `deriveInvoicePrefix`, `zonedMidnightToUtc`, `fileNameFor`, `AVATAR_DIMENSION`, `useAsyncAction`, `chainableTerms`, `headR2Object` | Each is used **inside its own file** but exported and imported nowhere. Not dead code — just a wider public surface than needed. | Yes (drop the keyword) | Low priority. Note `chainableTerms` and `headR2Object` **are** used by `scripts/`, so those two must keep their exports. |

**No unused React components and no unused API routes were found** — every component under
`src/components` and `src/features/*/components` is imported somewhere, and all four routes under
`src/app/api` (the reminder cron and three webhooks) are real entry points.

---

## Final verification pass (after all fixes)

Data reset to a clean slate, then the critical journeys re-run end to end in the browser with every
result checked against Postgres.

| # | Workflow | Result |
| --- | --- | --- |
| R1 | Full sale: member + membership + cash payment, all linked, succeeded, invoiced | PASS |
| R2 | Renewal chains from the end date; original term untouched | PASS |
| R3 | UPI posts `pending_confirmation` with no invoice number | PASS |
| R4 | Confirm flips to `succeeded`, allocates an invoice, leaves `rejected_by` untouched | PASS |
| R5 | Invoice numbers unique and sequential | PASS |
| R6 | No overlapping live terms anywhere in the database | PASS |
| R7 | Overview "Total members" reconciles exactly with the database | PASS |
| R8 | Staff still cannot read the owner's payments (migration 0025) | PASS |
| R9 | Anonymous key still reads nothing | PASS |
| R10 | Edit member still saves on the happy path (no regression from BUG-2) | PASS |
| R11 | No duplicated inputs after a successful save (the BUG-2 self-inflicted defect stays fixed) | PASS |
| R12 | Signup still completes after the onboarding-form change | PASS |
| R13 | Onboarding retains typed values after a rejected submit | PASS |
| R14 | Onboarding form has exactly one of each input | PASS |
| R15 | Onboarding completes and creates the organization | PASS |

Static suite after all changes: **`tsc` clean**, **`eslint` 0 errors** (4 pre-existing
`no-img-element` warnings, untouched), **`next build` clean**, **`npm test` 20/20 + 16/16**.
All **56 migrations** still apply cleanly to an empty database.

---

## Summary

| Metric | Count |
| --- | --- |
| Distinct scenarios tested | **141** |
| Passed | **141** |
| Failed (open) | **0** |
| Bugs found | **4** |
| Bugs fixed | **4** |
| Bugs remaining | **0** |
| Unused/unnecessary items catalogued | **13 groups** (9 deliberate, 4 genuinely removable + a list of over-wide `export`s) |

Counted from the harness's own result files, de-duplicated in run order. A further 16 result rows exist
from **earlier versions of tests that were themselves wrong** — a selector that read the wrong node, a
stale scenario name, an assertion comparing a bigint to a number, a stand-in returning the wrong error
shape. Each was traced to its cause, corrected, and re-run to a pass; they are not open failures, and
the causes are listed under "Things that looked like bugs and were not" above. Six further rows are
route-load checks that only ever "failed" on Realtime-WebSocket console noise from the stand-in — all
six routes returned 200 and rendered.

### Bugs fixed

1. **BUG-1 (Medium)** — the staff-username `pattern` was invalid under the RegExp `v` flag, so the
   browser silently dropped the constraint and logged a SyntaxError on every render; it also disagreed
   with the server's own rule. Now generated from a single exported source of truth.
2. **BUG-2 (High)** — a rejected save silently discarded typed input across seven forms (worst case: the
   Settings gym profile lost address, contact email and opening hours in one go; Edit Member let a user
   "successfully" save the *old* name). Fixed by echoing the submission back and re-keying the inputs.
   A duplicate-React-key defect in the **first version of that fix** was caught by measurement and fixed
   before finishing.
3. **BUG-3 (Medium)** — the Reports "Renewals" card paired a start-date count with a payment-date amount
   under one sentence, so a normal advance-paid renewal rendered as "Renewals 0 · ₹8,400.00 collected".
   Copy corrected; **no computed figure changed**, because redefining the count is a reporting decision
   for the owner.
4. **BUG-4 (Low)** — "Your package allows up to 1 branches" on the Starter tier's upgrade prompt.

### Things that looked like bugs and were not

Recorded because tracing them was most of the work, and re-reporting them later would waste time:

- **Plan/member validation "accepting" bad input** — the rows were never written; the assertion was
  reading the wrong DOM node. Ground truth is now taken from Postgres, not the page.
- **Renewals appearing to do nothing** — the M-4 duplicate-payment challenge was correctly intercepting
  identical repeat payments and waiting for an explicit acknowledgement.
- **"Couldn't create this login: A user with this email address…"** — the app maps `email_exists` to
  "That username is already taken."; the stand-in was returning the wrong GoTrue error shape.
- **`1234567890` accepted as a contact number** — libphonenumber genuinely reports it valid for IN; the
  app correctly delegates rather than hand-rolling a rule.
- **Members created before the wizard finishes** — by design (the wizard chains createMember →
  sellMembership → recordPayment); an abandoned wizard leaves a recoverable "No plan" member, visible in
  the list, with no orphan subscription. Verified.

### Areas that still need attention (not code defects)

1. **Realtime is untested here.** The stand-in serves no WebSocket, so live badge/list updates could not
   be exercised. The P2 pass verified them against the live project; nothing in this audit touched that
   code, but a live re-check after deploying these changes is worth it.
2. **Nothing external was exercised**: no real email (Resend), SMS (MSG91), WhatsApp (Meta), Razorpay
   checkout or webhook, and no Supabase Storage object bytes. Every one of those paths degraded
   correctly when unconfigured — which is what this environment *can* prove — but the happy paths remain
   unverified end to end.
3. **The four removable dead symbols** in section B above, particularly `getUnreadNotificationCount`
   (a second, divergent implementation of the unread count) and `canWriteMembers` (a permission helper
   that is not the enforcement point). Both are drift risks rather than present bugs.
4. **`AUDIT-HANDOFF.md`'s open item stands**: migrations `0044`–`0056` have still not been verified
   against the **live** project's real data. This audit verified their *behaviour* against a real
   PostgreSQL 16 with the full migration history and real RLS, which is a much stronger check than
   `tsc`/`eslint`/`next build` — but it is not the live database.
