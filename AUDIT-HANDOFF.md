# Audit handoff — pre-launch remediation

**Read this first if you are picking the audit work back up.** It is the "where things stand"
file; [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md) is the full P0/P1/P2 item list with per-finding
detail, and [CLAUDE.md](CLAUDE.md) is the project's general orientation layer.

Last updated: **2026-09-08**, after M-18's remaining half (`0056`) closed P1 completely and the
H-9 audit-log screen shipped.

---

## Where we are

A QA/production-readiness audit (2026-09-07) found **39 defects (2 critical, 9 high, 19 medium,
9 low)** plus 10 enhancements. Full report:
https://claude.ai/code/artifact/300fcbf5-2164-4f91-b342-e64c60317e46

| Batch | State |
| --- | --- |
| **P0** | **Code-complete.** 9 of 11 done; the 2 open ones are not code (see "Needs you" below). |
| **P1** | **Code-complete — all 12 of 12.** M-18's "one transaction" half closed by `0056`. |
| **P2** | **Code-complete.** 14 of 16 done; L-4 and L-8 are closed as judgements, not code. |

Migrations `0036`–`0050` are all **applied to the live Supabase project** — `0044`–`0050`
went in on 2026-09-08, in one transaction, with `0047`'s two `has_function_privilege` checks
coming back as expected afterwards. **None of the seven has been re-verified against live data
beyond that.** Migrations `0051`–`0056` (`0051` — M-2 — and `0056` — M-18's remaining half —
each came from a different parallel session than the `0052`–`0055` P2 batch) are written and
locally tested but **not applied**. Both are where to pick up (see "Do this first").

---

## Do this first

1. **Apply `0051`–`0055`, code first.** `0052` narrows `staff_memberships_select` to
   "your own row, or any row if you are the owner", so a build that still reads a colleague's
   row directly will come back empty. Deploy the code (which reads `org_staff_directory`
   instead), then apply. After applying, check:
   - `select has_function_privilege('anon', 'public.org_staff_directory(uuid)', 'execute')`
     → **false**, and the same for the eight other functions `0052` revokes.
   - Sign in as staff and as a trainer: the Roles screen must still show every colleague's
     **name and role**, and must no longer show anyone else's phone/email/username.
   - `select * from document_sequences` **before** applying `0053`, then again after: any
     legacy `period_key = 'ALL'` counter must have carried its `next_value` into the year row.
     Then record one cash payment and confirm the invoice number continues the branch's series
     rather than restarting at `0001`.
2. **Re-verify `0044`–`0050` against the live project.** They are applied and the privilege
   checks passed, but nothing else about them has been exercised against real rows. The
   per-finding checks are in AUDIT-BACKLOG.md's P1 section; the three worth doing first, because
   they touched existing data rather than only adding to it:
   - **`0047` backfilled invoice numbers** onto every succeeded payment that had none (14 at
     audit time), in `paid_at` order, continuing each branch's own counter. Read those rows back:
     the numbers should be contiguous per branch and every succeeded payment should now carry
     one.
   - **`0046` moved the encrypted secrets into side tables and dropped the old columns.** Confirm
     Settings still reports the gateway/WhatsApp integrations as connected, and that a staff
     token gets nothing from `payment_gateway_secrets` / `whatsapp_secrets`.
   - **`0044`'s count** — sign in as the branch-scoped staff account and confirm the plan-limit
     count now matches the owner's (the 36-vs-54 shape).
3. **Apply `0056`.** Makes `sellMembershipCore`'s cancel-then-insert one atomic call
   (`sell_membership_write`) instead of two — no existing data is touched, only a new function.
   After applying, check `select has_function_privilege('anon', 'public.sell_membership_write(uuid,
   uuid,uuid,uuid,text,date,date,bigint,bigint,text,text,uuid,uuid[])', 'execute')` → **false**
   (the exact parameter list matters here — Postgres drops `char(3)`'s length modifier from a
   function's catalog signature, so a check using the column's own type would silently check the
   wrong thing). Then sell a membership over an existing live term (Extend/Change plan) and
   confirm it still works exactly as before — the RPC is now the only path, not an alternative one.
4. **Then what's left**: the five live checks in MEMBERSHIP-PAYMENT-RENEWAL.md §7. The
   owner-facing audit-log screen is built now (`/dashboard/audit-log`, "Activity" in the nav) —
   no migration needed, since `audit_log`'s RLS has been in place since `0042`. Click through it
   once real data exists: sign in as owner, make a change (sell a membership, edit a plan),
   confirm it shows up with the right actor name and a sensible before/after diff.

---

## What P2 actually changed

Full detail and the verification for each is in AUDIT-BACKLOG.md's P2 section. In one line each:

| ID | What changed | Migration |
| --- | --- | --- |
| **M-15** | `staff_memberships_select` narrowed to own-row-or-owner; `org_staff_directory()` returns names and roles only, never contact details | `0052` |
| **L-5** | Nine (not four) `SECURITY DEFINER` functions revoked from `public, anon` — both revokes | `0052` |
| **M-2** | Rejecting a payment writes `rejected_by` / `rejected_at`, not `confirmed_by` (from a parallel session; this pass dropped its own equivalent) | `0051` |
| **L-1 / L-2** | The stored invoice prefix wins over the gym's current name, and the sequence keys on the year in the gym's own timezone; legacy counters are carried forward, not restarted | `0053` |
| **L-3** | `prune_payment_provider_events()` (processed rows only) and `run_retention()`, called by the reminder cron | `0054` |
| **L-6** | The last two functions with a mutable `search_path` are pinned | `0055` |
| **M-5** | Restoring a member pre-checks who holds the phone number and names them, instead of a raw `23505`; separately, `countActiveSubscriptionsByPlan` (Plans-page usage bar) now excludes soft-deleted members via `members!inner(deleted_at)` — the same P0.1 bug shape in a query that pass never touched, found and fixed in parallel by another session | — |
| **M-6** | SMS reminders gained a trainer refusal, the billing guard and a rate limit | — |
| **M-7** | Freeze/unfreeze resolve today in the branch's timezone, not UTC | — |
| **M-17** | Multi-org membership resolves deterministically (oldest first) | — |
| **L-7** | A failed login keeps the email in the field | — |
| **L-4** | **Not done** — measured: the move works, but it breaks every future unqualified `citext` DDL | — |
| **L-8** | **Deliberate** — no hard-delete path exists; a photo retention rule is M-19's call | — |

---

## What P1 actually changed

Full detail and the verification for each is in AUDIT-BACKLOG.md. In one line each:

| ID | What changed | Migration |
| --- | --- | --- |
| **H-8** | Plan caps are counted with the organization's authority, not the caller's — staff counted 36 against a real 54 | `0044` |
| **H-7 / L-9** | `notifications_update` dropped, insert narrowed to `created_by = auth.uid()` + owner-or-staff + branch, all policies retargeted to `authenticated` | `0045` |
| **M-14** | Encrypted gateway/WhatsApp secrets moved to owner-only side tables and dropped from the staff-readable rows | `0046` |
| **M-1** | Allocation and the write that uses the number happen in one statement; unnumbered payments backfilled | `0047` |
| **M-11** | Reminders are idempotent (claim-before-send), resolved in the gym's own timezone, catch up a missed day, and surface in Settings | `0048` |
| **M-12** | Failed webhook events are visible to the owner and retriable, without exposing the raw payload | `0049` |
| **M-9** | Already shipped in `c55aabe` — verified, not rebuilt | — |
| **M-8** (P2, pulled forward) | Staff temp passwords come from `crypto.randomInt`, not `Math.random()` | — |
| **M-13** | An owner can move a member (and their terms — never their payments) between branches | — |
| **M-3** | One shared limits module bounds every form field's length and range | — |
| **M-10** | The weekly owner digest is real; the payment-due toggle is hidden rather than lying | `0050` |
| **M-18** (remaining half) | Cancel-then-insert is one atomic `SECURITY DEFINER` call, not two RLS-client calls with manual restore-on-failure | `0056` |

---

## How P1 and P2 were verified, and what that does *not* cover

This session had **no network egress to Supabase and no credentials**, so instead of guessing,
**a real PostgreSQL 16 was started locally and the entire migration history applied to it.**

That turned out to be the single most useful thing available here, and it is worth rebuilding
rather than re-deriving:

- `initdb` + `pg_ctl` from `/usr/lib/postgresql/16/bin` (server binaries are present even though
  no cluster is). It must run as the `postgres` user, and **not out of the scratchpad** — that
  directory's permissions get reset back to `0700 root` while the server is running, and
  Postgres PANICs the moment the checkpointer cannot reach `pg_control`. Use `/var/lib/pgtest`.
- A ~60-line Supabase shim: the `anon` / `authenticated` / `service_role` roles, an `auth`
  schema with `users` + `uid()` + `jwt()`, a `storage` schema with `buckets`/`objects`/
  `foldername()`, the `supabase_realtime` publication, and — deliberately — Supabase's own
  `alter default privileges ... grant execute on functions to anon, authenticated,
  service_role`. **Include that last one**, or the shim is more permissive than reality and the
  "both revokes" trap silently passes. Roles are cluster-wide, so guard their creation with
  `if not exists` or a second database aborts the shim.
- RLS is exercised by `set local role authenticated; set local request.jwt.claim.sub = '<uuid>';`
  inside a transaction — exactly how Supabase evaluates it.

**Result: all 55 migrations apply cleanly to an empty database, zero failures**, and every P1
behaviour was reproduced against real Postgres with a real owner / branch-scoped staff /
trainer. The headline numbers, all measured rather than asserted:

- **H-8's bug reproduces exactly**: 36 members visible to staff, 54 to the owner; the new
  function returns 54 to both.
- **M-1 is genuinely gapless**: a number allocated inside a transaction that then rolls back is
  **not consumed** — the next allocation reissues it.
- **M-13's "payments never move" is enforced by the database**, not by intent: `0042`'s
  immutability trigger refuses an owner's attempt to change `payments.branch_id`.
- **M-12's summary provably carries no payload** — checked against
  `pg_get_function_result`, not by reading the SQL.

The P2 pass added, on the same replica:

- **M-15's before/after is measured**: owner reads 3 staff rows, staff 1, trainer 1 — while
  `org_staff_directory` still returns all three names to the trainer, and refuses another
  tenant with `42501`.
- **L-5 is confirmed by privilege, not by reading the grant statements**:
  `has_function_privilege('anon', …)` is `false` for all nine functions afterwards.
- **L-1/L-2 are exercised end to end**: `IY-2026-0001` → `0002`; renaming the gym and passing a
  different prefix still yields `IY-2026-0003`; a new year opens `NG-2099-0001`; and a legacy
  `'ALL'` counter sitting at 42 produces `IY-2026-0043`, not a re-issued `0001`.
- **M-5's failure mode is real**: the `members_org_phone_uq` violation was reproduced, and the
  new pre-check names the right member.
- **L-6 leaves nothing behind**: excluding extension-owned functions, **zero** project functions
  in `public` or `app` have a mutable `search_path`; the `updated_at` and payment-immutability
  triggers both still behave after redefinition.
- **L-4 was tested rather than assumed** — the move succeeds and `no_overlapping_terms` keeps
  working, but `create table probe (v citext)` then fails with `type "citext" does not exist`.
  That is why it is not being done.

Plus, outside the database: 35/35 validation assertions (M-3), 18/18 date assertions for the
reminder window and digest weekday (M-11/M-10), both digest email states rendered and measured
in Chromium at 375/640/900 (M-10), and `tsc` / `eslint` / `next build` clean throughout.

**What this does not cover, stated plainly:**

- **Nothing ran against the live project.** The local Postgres proves the SQL is correct and the
  RLS behaves as intended; it says nothing about how the live project's four real tenants'
  existing data survives these migrations.
- **No signed-in browser pass.** There were no credentials and no egress, so the new UI —
  the Reminder activity card, the gateway-events retry, the Move-branch sheet, the Roles screen
  reading from the directory, the login email round-trip, every new validation message — has not
  been clicked through.
- **Nothing went through PostgREST or GoTrue.** The app's own round trips (the new RPC calls
  including `org_staff_directory`, the secrets fallback, the retry action, the retention call in
  the cron route) are reasoned from the code plus the database behaviour above.

**M-2 re-ran this exact setup from scratch** in the parallel session that produced `0051` — the
earlier local cluster was gone (session restart), so it was rebuilt (same shim, same method)
rather than assumed still correct. **All migrations apply cleanly to a fresh empty database**
(51 at the time; 55 after this pass). The specific fix — rejecting
a pending UPI payment now writes `rejected_by`/`rejected_at` instead of `confirmed_by`/
`confirmed_at` — was reproduced as a real owner under RLS: the UPDATE succeeds, `confirmed_by`/
`confirmed_at` stay null, and `audit_log`'s `changed_fields` for that transition reads exactly
`{status,rejected_at,rejected_by}`. Same caveats as above — no live project, no browser pass.

**M-5 (P2) reused the same rebuilt cluster.** Two fixes, no migration: `countActiveSubscriptionsByPlan`
(Plans screen usage bar) now excludes soft-deleted members via `members!inner(deleted_at)`, same
shape as P0.1's dashboard-tile fix; `restoreMember` now gives a clear message instead of a raw
Postgres string when restoring collides with a phone number a new member has since taken over
(`members_org_phone_uq` is a partial index scoped to `deleted_at is null`, so that collision is
real and reachable, not hypothetical). Reproduced both directly: seeded a deleted member with an
active term, confirmed the old row-counting query returned a leaked `1` where the new
member-joined query returned `0`; then created a second member on the freed phone number and
confirmed restoring the first raises `duplicate key value violates unique constraint
"members_org_phone_uq"` verbatim — exactly the error the new `23505` branch catches.

**M-18's remaining half (`0056`) also rebuilt the cluster from scratch** — a fresh shim, all 56
migrations applying cleanly to an empty database. `sell_membership_write` was exercised directly
(not through the app, since there is no live Supabase session to click through here): a normal
sell inserts; a sell that correctly lists both of a member's overlapping terms cancels both and
inserts the new one, in one call; a sell whose insert then collides with a *third*, un-listed
overlapping term fails, and — the actual atomicity claim — the term the call **did** list as
superseded is confirmed still `active` afterward, not `cancelled`, so the whole call rolled back
together rather than leaving a half-cancelled member. A stale confirmation (a listed term already
changed by the time the call runs) is refused with `P0002` before any insert is attempted; a
cross-organization call is refused with `42501`. This also caught a real instance of the both-
revokes trap the P2 pass had just documented: `has_function_privilege('anon', ...)` still read
`true` after revoking only from `public`, exactly as 0052's own comment warns — fixed by also
revoking from `anon` explicitly, then reconfirmed `false`.

**The H-9 audit-log screen was verified the same way**, no migration needed since `audit_log`'s
RLS has been live since `0042`: triggered a real `UPDATE` as an authenticated owner and confirmed
`changed_fields` came back `{updated_at,list_price_minor}` — the shape the UI's noise-filtering
(drop `updated_at`/`created_at`, keep the rest) is built to handle; the owner's own `select ...
order by id desc` read all 4 seeded rows for their org, the identical query as staff read `0`,
and a second organization's rows were confirmed invisible to the first owner. `org_staff_directory`
resolved both seeded users' names for the actor-name lookup correctly.

---

## Needs you, not code

- **Apply `0051`–`0056`** — see "Do this first", and note the code has to ship before `0052`.
  The live project has four real tenants on it, so whether and when is your call.
- **M-16** — Supabase Dashboard → Authentication → enable leaked-password protection and raise
  the minimum length. One toggle; still flagged by the security advisor.
- **M-19** — terms and privacy policy need drafting (and probably legal review) before charging
  Indian gyms for member-data processing under the DPDP Act. No `/terms` or `/privacy` route
  exists and there is no consent step at signup.
- **`.env.local`'s `SUPABASE_SECRET_KEY` is a placeholder** (and in a fresh cloud session there
  is no `.env.local` at all). The Admin API returns "Invalid API key", so signup / invite /
  password-reset are non-functional **locally**. Get the real one from Supabase Dashboard →
  Project Settings → API Keys → `service_role`.
- **Re-check the "JWT issued at future" Vercel error group** after a few days of traffic. The
  retry fix (`73ee05f`) shipped *after* the last occurrence, so it is plausibly resolved but has
  not been observed working in production.

---

## Traps this work hit — do not rediscover them

1. **Locking down a Postgres function needs BOTH revokes, and it fails silently.**
   `revoke … from anon` is a no-op (EXECUTE is granted to `PUBLIC` by default and `anon`
   inherits it). `revoke … from public` is *also* not enough (Supabase's default privileges add
   explicit role grants). This shipped wrong **twice** — `0038` and `0040` are the corrections.
   Always confirm with `has_function_privilege()` afterwards. Every function added in `0044`,
   `0047`, `0048` and `0049` writes both revokes and was checked this way.
2. **Check what a policy is holding up before dropping it.** C-2 looked like a one-line policy
   drop, but `next_invoice_number()` was SECURITY INVOKER and *depended* on it — dropping it
   alone would have broken every payment in the app.
3. **RLS is row-level, so "can read the row" means "can read every column on it."** M-14 existed
   entirely because the application code was careful and PostgREST is not obliged to be. If a
   column must be narrower than its table, it needs its own table.
4. **A SECURITY DEFINER function's own membership check is the only thing left.** Definer rights
   turn "count my org's members" into a cross-tenant oracle unless the function itself refuses a
   `p_org` the caller does not belong to. `0044`, `0047` and `0049` each do that first, before
   anything else.
5. **`subscriptions_update` has no WITH CHECK**, so Postgres reuses its USING clause for the new
   row. A branch-scoped staff member moving a term to another branch is **refused**, not
   filtered to zero rows — worth knowing before assuming a write "just does nothing".
6. **The in-app Browser pane holds a 0×0 viewport while hidden**, so React never paints and
   dispatched clicks silently fail to land. Drive the installed Chrome headless over CDP
   instead — Node 22's global `WebSocket` speaks it, no npm install. Use real
   `Input.dispatchMouseEvent` / `Input.insertText`, not `element.click()`.
7. **Most source files are CRLF.** Multi-line `perl`/Python replacements keyed on `\n` match
   nothing and fail silently — read the file, replace exact substrings, write it back with
   `newline=''`. Heredocs also mangle Windows backslash paths; use forward slashes.
8. **Semantics changed, so check call sites:** `revenue.totalMinor` now means **gross** (use
   `netMinor` to display revenue), `checkRateLimit` is **async**, `createNotification`'s
   `createdBy` is now **required**, and `allocateInvoiceNumber` is gone — the replacement is
   `attachInvoiceNumber(supabase, paymentId, orgName)`, called **after** the payment is
   `succeeded`.
9. **`confirmSupersede`, `observedAmountMinor` and `confirmDuplicate` are required inputs by
   design** — a new call site must decide deliberately rather than inheriting a permissive
   default. That is exactly how the webhook came to be missing C-1's amount check.

---

## Testing setup (throwaway, in scratchpad — rebuild as needed)

**For SQL and RLS**: the local Postgres + shim described above. This is the cheapest way to
prove a migration is right when there is no egress, and it caught two real problems this pass
(a non-re-runnable `0046`, and a comment about RLS behaviour that the database disproved).

**For the signed-in UI** (needs credentials + egress, neither of which this session had): a CDP
driver over Node's global `WebSocket`, launching Chrome headless with `--remote-debugging-port`,
then reading `/json/list` for the page target. Sign in as `owner@fitdesk.demo` /
`FitDesk-Demo-2026!` (restored 2026-09-07). Wait ~7s after navigation for Suspense to settle
before asserting, prefer measuring (`getBoundingClientRect`, `elementFromPoint`, computed
styles) over eyeballing screenshots, and delete any rows a run creates.

**For emails**: render the template to a file and open it in Chromium at 375px, asserting
`document.documentElement.scrollWidth <= window.innerWidth`. A screenshot alone hides overflow
behind a scrollbar. `playwright` is not a project dependency — install it in the scratchpad.

---

## Working agreement

Update this file and AUDIT-BACKLOG.md at the end of **each milestone**, then commit and push.
`main` auto-deploys to Vercel, so unpushed work is not live.

Other sessions have committed to this same working tree concurrently. Check `git status` before
staging, and stage explicit paths rather than `git add -A`.
