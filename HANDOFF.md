# Handoff — pre-launch audit remediation

**Read this first if you are picking the audit work back up.** It is the "where things stand"
file; [AUDIT-BACKLOG.md](AUDIT-BACKLOG.md) is the full P0/P1/P2 item list with per-finding
detail, and [CLAUDE.md](CLAUDE.md) is the project's general orientation layer.

Last updated: **2026-09-07**, at commit `ec83af3` + the uncommitted work listed below.

---

## Where we are

A QA/production-readiness audit (2026-09-07) found **39 defects (2 critical, 9 high, 19 medium,
9 low)** plus 10 enhancements. Full report:
https://claude.ai/code/artifact/300fcbf5-2164-4f91-b342-e64c60317e46

| Batch | State |
| --- | --- |
| **P0** | **Code-complete.** 9 of 11 done; the 2 open ones are not code (see "Needs you" below). |
| **P1** | 1 of 12 done (H-9). **This is where to pick up.** |
| **P2** | Not started (16 items). |

Migrations `0036`–`0042` are **applied to the live Supabase project** and each was verified
against it afterwards.

---

## Done, and how each was actually verified

Nothing below was signed off on `tsc`/`eslint`/`next build` alone — that combination missed
every one of these in the first place, and missed two more *during* the work (see "Traps").

### P0

| ID | What changed | Verified by |
| --- | --- | --- |
| **C-1** | Webhook refuses to settle when the gateway's amount disagrees with the row. `observedAmountMinor` is a required input so no caller can silently opt out. | 15/15 harness against real Razorpay payload shapes, incl. a link saying ₹5,000 while the payment says ₹1 |
| **C-2** | `document_sequences` is service-role/definer only (`0036`) | live: staff sequence reset 2 rows → **0**, allocator still returns `DG-2026-0095` |
| **H-1** | Four error boundaries on a shared `ErrorState` | browser: bad member id → "We couldn't find that page", not Next's raw exception |
| **H-2** | Rate limiting moved into Postgres (`0039`/`0040`); `checkRateLimit` is now **async** | live: 3-limit returns true,true,true,**false**,false |
| **H-3** | Refunds attributed to `refunded_at`, not the original month | live: June **₹29,972 → ₹32,772 and stable**; July now shows the ₹2,800 |
| **H-4** | Both missing composite FKs (`0037`) | live: bogus and cross-org refs refused, nulls still accepted |
| **H-5** | Selling over a live term returns `needsConfirmation` first | browser: "259 days still unused · ₹27,000.00 paid", submit disabled |
| **H-6** | Overlap check handles multiple terms (was `.maybeSingle()`) | live: returns 2 rows where it used to error, sale then inserts |
| **M-4** | Duplicate-payment challenge via a `SECURITY DEFINER` boolean (`0041`) | browser: 2nd identical payment challenged; trainer still reads **0** payments |
| **M-18** | Failed rollback in `sellMembership` is surfaced, not discarded | same function as H-5/H-6 |

### P1

| ID | What changed | Verified by |
| --- | --- | --- |
| **H-9** | `audit_log` + triggers on payments/subscriptions/plans/staff, and settled-payment money made immutable (`0042`) | live: owner rewrite of amount **refused**, back-dating **refused**, refund still works (160 rows) with 160 audit rows and the actor captured; owner can **delete 0 / update 0 / forge 0** audit rows; staff read **0**. Browser: a real UI payment produced an `INSERT` audit row with `has_actor: true` |

### Found and fixed while verifying (not in the original audit)

- **`SummaryCard` dropped its `hint` whenever a `comparison` was also passed** — so H-3's
  refund explanation was invisible; the card read "NET REVENUE" with nothing accounting for it.
- **The Sheet backdrop dimmed only the strip above the panel.** Measured at 1280×900:
  backdrop 1280×472, leaving **428px below and 384px of gutter each side undimmed**. Fixed to
  `absolute inset-0` + `relative` panel. The side drawer uses the same pattern but is a
  full-height row, so it was already correct and was left alone.

---

## Pick up here — P1, in this order

1. **H-8 — plan member-limits under-count for branch-scoped staff.** `countResource`
   (`features/billing/limits.ts`) counts through the caller's RLS client, and `members_select`
   is branch-scoped, so it compares a *branch* count against an *organization* limit.
   Measured: owner session counts **54**, staff session counts **36** — staff can add 18
   members past the cap. Fix by counting through the service client or a `SECURITY DEFINER`
   counting function. Direct SaaS revenue leakage; cheapest high-value item left.
2. **H-7 — staff can rewrite or forge any notification in the org.** `notifications_update` /
   `notifications_insert` are org-scoped with no role or author check. Verified: a staff token
   rewrote all 6 notifications. `notifications_update` is vestigial now that read state lives in
   `notification_reads` (0024) — drop it, and narrow insert. Also switch both policies from the
   `public` role to `authenticated` (that is L-9, same edit).
3. **M-14 — encrypted gateway/WhatsApp secrets are readable by staff.** RLS is row-level, so
   `key_secret_encrypted` etc. come back on a `select=*`. Move the encrypted columns to a side
   table with no `authenticated` policy, or expose a safe-columns view.
4. **M-1 — invoice numbers are neither gapless nor guaranteed.** 14 succeeded payments have
   none; both non-webhook paths allocate *before* the write so a failure burns a number. The
   webhook already has the right ordering (guarded update first, then allocate) — copy it.
5. Then M-11, M-12, M-9, M-13, M-3, M-10 as listed in AUDIT-BACKLOG.md.

**An audit-log UI does not exist yet.** H-9 gives owners a readable trail via RLS, but nothing
surfaces it. Worth a small screen once P1 is further along.

---

## Needs you, not code

- **M-16** — Supabase Dashboard → Authentication → enable leaked-password protection and raise
  the minimum length. One toggle; still flagged by the security advisor.
- **M-19** — terms and privacy policy need drafting (and probably legal review) before charging
  Indian gyms for member-data processing under the DPDP Act. No `/terms` or `/privacy` route
  exists and there is no consent step at signup.
- **`.env.local`'s `SUPABASE_SECRET_KEY` is a placeholder.** The Admin API returns "Invalid API
  key", so signup / invite / password-reset are non-functional **locally**. Get the real one
  from Supabase Dashboard → Project Settings → API Keys → `service_role`. Neither the Vercel nor
  the Supabase MCP can retrieve it.
- **Re-check the "JWT issued at future" Vercel error group** after a few days of traffic. The
  retry fix (`73ee05f`) shipped *after* the last occurrence, so it is plausibly resolved but has
  not been observed working in production.

---

## Traps this work hit — do not rediscover them

1. **Locking down a Postgres function needs BOTH revokes, and it fails silently.**
   `revoke … from anon` is a no-op (EXECUTE is granted to `PUBLIC` by default and `anon`
   inherits it). `revoke … from public` is *also* not enough (Supabase's default privileges add
   explicit role grants). This shipped wrong **twice** — `0038` and `0040` are the corrections.
   Always confirm with `has_function_privilege()` afterwards.
2. **Check what a policy is holding up before dropping it.** C-2 looked like a one-line policy
   drop, but `next_invoice_number()` was SECURITY INVOKER and *depended* on it — dropping it
   alone would have broken every payment in the app.
3. **The in-app Browser pane holds a 0×0 viewport while hidden**, so React never paints and
   dispatched clicks silently fail to land. Drive the installed Chrome headless over CDP
   instead — Node 22's global `WebSocket` speaks it, no npm install. Use real
   `Input.dispatchMouseEvent` / `Input.insertText`, not `element.click()`.
4. **Most source files are CRLF.** Multi-line `perl`/Python replacements keyed on `\n` match
   nothing and fail silently — use the Edit tool. Heredocs also mangle Windows backslash paths;
   use forward slashes, which Windows accepts.
5. **Semantics changed, so check call sites:** `revenue.totalMinor` now means **gross** (use
   `netMinor` to display revenue), and `checkRateLimit` is **async**.
6. **`confirmSupersede`, `observedAmountMinor` and `confirmDuplicate` are required inputs by
   design** — a new call site must decide deliberately rather than inheriting a permissive
   default. That is exactly how the webhook came to be missing C-1's amount check.

---

## Testing setup (throwaway, in scratchpad — rebuild as needed)

A CDP driver over Node's global `WebSocket`, launching
`C:/Program Files/Google/Chrome/Application/chrome.exe --headless=new
--remote-debugging-port=9333 --user-data-dir=<temp>`, then reading
`http://127.0.0.1:9333/json/list` for the page target. Sign in as
`owner@fitdesk.demo` / `FitDesk-Demo-2026!` (restored 2026-09-07 — the stored password no
longer matched, which is what blocked the audit from signing in at all).

Wait ~7s after navigation for Suspense to settle before asserting, prefer measuring
(`getBoundingClientRect`, `elementFromPoint`, computed styles) over eyeballing screenshots —
that is what turned the backdrop bug from a hunch into a number — and delete any rows a run
creates.

---

## Working agreement

Update this file and AUDIT-BACKLOG.md at the end of **each milestone**, then commit and push to
`main`. `main` auto-deploys to Vercel, so unpushed work is not live.

Note another session has been committing to this same working tree concurrently
(`898d315`, `ccc25c8`, and the `0043_payment_renewal_intent` work). Check `git status` before
staging, and stage explicit paths rather than `git add -A`.
