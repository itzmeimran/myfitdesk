@AGENTS.md

# FitDesk — project state

Gym management SaaS. Full architecture blueprint is in [plan.md](plan.md) — read it before making
structural decisions (tenancy, RLS, money, notifications). This file is the fast-orientation layer:
what's actually built vs. planned, exactly as of the last session.

## Stack

Next.js 16 (App Router, Turbopack) + TypeScript + Tailwind v4, Supabase (Postgres/Auth), deployed
nowhere yet (local dev only). Git repo is initialized and pushed to `origin/main` on GitHub
(`itzmeimran/myfitdesk`).

## Credentials

`.env.local` (git-ignored, never commit) holds:
- `NEXT_PUBLIC_SUPABASE_URL` — https://pgedlnxuuelmtpmbkdwm.supabase.co
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — safe client-side, RLS applies
- `SUPABASE_SECRET_KEY` — bypasses RLS. **Server-only.** Guarded by the `server-only` package in
  `src/core/db/service-client.ts` and by an ESLint rule blocking `features/**` from importing it
  (see `eslint.config.mjs`). Never put this in a `NEXT_PUBLIC_*` var or client component.

Demo login (seeded, no other data): `owner@fitdesk.demo` / `FitDesk-Demo-2026!`

## Run it

```bash
npm run dev
```

If login fails with a generic "email or password doesn't match" but the credentials are right,
check for a TLS interception issue first (see Known gotchas below) before assuming an auth bug.

## What's built (some verified only by typecheck/lint/build, not a browser — see note below)

- **Schema** (`supabase/migrations/0001_init.sql`, applied to the live Supabase project via SQL
  Editor): `organizations` → `gyms` → `branches` → `members` / `membership_plans` /
  `member_subscriptions` / `payments`. Composite FKs on `(parent_id, organization_id)` everywhere,
  RLS enabled + forced on every table, `app` schema holds the RLS predicate functions
  (`current_user_org_ids`, `current_user_branch_ids`, `is_owner`). No roles/permissions tables yet
  — just `staff_memberships.role` = `'owner' | 'staff'`. No tax columns, no audit log, no
  notifications tables yet.
- **Auth**: real Supabase Auth, single email/password login (`src/app/login`,
  `src/features/auth/actions.ts`). `src/proxy.ts` (Next 16's renamed middleware) enforces the
  redirect — verified by hitting `/dashboard/members` unauthenticated and landing on `/login`.
- **Session/tenancy resolution**: `src/core/auth/get-session-context.ts` resolves the signed-in
  user's org + branches from `staff_memberships` through the RLS-scoped client. Single-org
  assumption for now (see file comment for what changes when that's no longer true).
- **Dashboard** (`src/app/dashboard/`): Overview screen with real tile counts
  (`src/features/dashboard/queries.ts`) — active/total/expiring/expired, all computed by live
  Supabase queries, correctly showing 0 on an empty account. Members screen: real list + add-member
  form (`src/features/members/`), phone normalized to E.164 via `src/core/phone/normalize.ts`,
  per-org phone uniqueness enforced by the DB constraint.
- **Three Supabase clients** per plan.md's rule: `src/core/db/{browser,server,service}-client.ts`.
  `src/core/config/{public,server}.ts` splits env validation so the secret key can't leak into
  client code even by accident.
- **Seed script**: `scripts/seed-demo.mjs` — creates exactly one demo login + one
  org/gym/branch. Re-runnable safely (upserts). No fake members/payments/plans — by design, per
  explicit instruction.
- **Selling a membership** (`src/features/subscriptions/`): member detail page
  (`/dashboard/members/[memberId]`) has a sell form — pick an active plan (prefills price/duration
  from the plan snapshot) or enter a fully custom membership (name/duration/price, `plan_id` null).
  Editing `priceRupees` away from the plan's list price requires a `priceOverrideReason`, matching
  the DB's `price_override_needs_reason` check constraint. Handles the `no_overlapping_terms`
  exclusion-constraint violation (23P01) with a friendly "already has an active membership" message.
  This is what makes the Overview tiles (Active/Expiring/Expired) show non-zero numbers.
- **Payments** (`src/features/payments/`): record a payment against a member (optionally tied to a
  subscription) from the member detail page — `cash`/`card`/`bank_transfer`/`cheque` post as
  `succeeded`, `upi` posts as `pending_confirmation`. Branch-wide transactions list at
  `/dashboard/payments` with owner-only Confirm/Reject buttons for pending UPI payments (gated in
  the UI by `ctx.role`, enforced server-side by the `payments_confirm_owner` RLS policy either way).
- **Plans** (`src/features/plans/`, `/dashboard/plans`): list + owner-only create/archive against
  `membership_plans`. Archiving sets `status='archived'` (plans are never hard-deleted, per the
  catalogue/contract separation in plan.md §7.5).
- **Branches** (`src/features/branches/`, `/dashboard/branches`): list of the org's branches +
  owner-only create, plus a working switcher (see below).
- **Branch switcher**: active branch scope lives in the `?branch=` URL search param per plan.md
  §6.4 (owner decision made — URL param over a cookie shortcut). `getSessionContext(requestedBranchId?)`
  (`src/core/auth/get-session-context.ts`) resolves it against the caller's actual branches, falling
  back to the first one for a missing/unknown/forged id. Every `dashboard/**/page.tsx` reads
  `searchParams` and passes `resolveBranchParam(await searchParams)` (`src/core/navigation/branch-param.ts`)
  through — layouts don't receive `searchParams` in this Next.js version (they don't rerender on
  navigation), so `dashboard/layout.tsx` can't resolve it itself. The header branch name/switcher
  (`src/features/branches/components/BranchSwitcher.tsx`) and the nav bar
  (`src/app/dashboard/dashboard-nav.tsx`) are Client Components reading `useSearchParams()` instead,
  each wrapped in its own `<Suspense>` in the layout with a plausible static fallback. Internal links
  that cross screens (member rows, payments → member detail, the back-link on member detail, "Add a
  member") carry `?branch=` forward by hand; the nav bar carries it automatically. The Branches
  screen also has a per-row "Switch" link. Verified by `tsc`/`eslint`/`next build` only — this
  session had no Supabase network egress (see Known gotchas), so exercising the actual dropdown/link
  clicks in a browser against live data is still unverified.

## Not built yet

From the original `Gym Owner Dashboard.dc.html` design (imported from Claude Design, project id
`9e939f7d-a209-473d-8365-fee8b5d42f35`, file "Gym Owner Dashboard.dc.html" — re-fetchable via the
`DesignSync` tool if useful for visual reference), Login/Overview/Members/Payments/Plans/Branches
are now rebuilt against real data (see "What's built"), and the branch switcher too. Still to build:

1. **Roles/Staff screen** — invite staff, assign role. `staff_memberships` table exists (just
   `role text check (role in ('owner','staff'))`, no `staff_invitations` table — that's the trimmed
   MVP schema, not the full `staff_invitations`/`roles`/`role_permissions` design in plan.md §5–§6.3).
   **Needs an owner decision before building**: plan.md §6.3 is explicit that staff must be invited
   by link, never given a generated password — which means an email-invite flow via
   `supabase.auth.admin.inviteUserByEmail`, which needs the *service-role* key. `features/**` is
   lint-blocked from importing the service client on purpose (RLS must govern every feature
   mutation); an invite flow would have to live in a Route Handler outside `features/**` instead,
   closer to the "admin scripts / webhook handlers / signup RPC" carve-out the ESLint comment
   already names. That's an architecture choice (plus a new `staff_invitations` table/migration for
   expiry + revocation) the project owner should confirm before it's built, not something to infer.
2. **Settings screen** — gym profile, reminder toggles, GST fields. GST is explicitly out of scope
   (plan.md §12.3). "Reminder toggles" implies notification preferences, and there are no
   notification tables in this schema at all yet — CLAUDE.md already hedges this one ("just the
   toggle groundwork if built at all"), so it's being left for the owner to scope rather than guessed
   at.
3. Attendance — explicitly deferred to "MVP 2" per user instruction. Do not build unless asked.

## Known gotchas

- **This machine's AVG Antivirus TLS-intercepts HTTPS.** Node needs
  `NODE_EXTRA_CA_CERTS=C:\ProgramData\AVG\Antivirus\wscert.pem` to trust it. The user's shell
  profile sets this already. **If you start the dev server via a tool that spawns a process without
  inheriting the shell environment** (this happened with the Claude Code browser preview tool),
  Supabase calls fail with `AuthRetryableFetchError: fetch failed` / `unable to verify the first
  certificate`, which looks exactly like a wrong-password error from the UI. Always start the dev
  server via a plain Bash background command, not the browser-preview tool's own process spawn, on
  this machine.
- **Cloud/remote sessions may not have network egress to Supabase at all.** In a Claude Code on the
  web / remote-environment session, a direct call to `pgedlnxuuelmtpmbkdwm.supabase.co` (including
  the exact connectivity check this file's setup instructions ask for) can fail with `Host not in
  allowlist: pgedlnxuuelmtpmbkdwm.supabase.co. Add this host to your network egress settings to
  allow access.` — this is the *environment's* network policy, not a code bug, and nothing in the
  repo or `.env.local` fixes it. It blocks every live-DB check (seed script, connectivity check,
  and manually testing that a write path actually works) — `npx tsc --noEmit` / `npx eslint .` /
  `npx next build` still work since they don't touch the network. If you hit this, say so plainly
  rather than claiming a feature is "verified" — the fix is on the environment's network egress
  allowlist (add the Supabase host), which only the project owner can change from the environment
  settings, not something to work around in code.
- Next.js 16 renamed `middleware.ts` → `proxy.ts` and the export from `middleware` → `proxy`. This
  project already uses the new convention (`src/proxy.ts`). Don't recreate `middleware.ts`.
- `src/core/db/database.types.ts` is hand-authored, not generated. It must include `Views`,
  `Functions`, `Enums`, `CompositeTypes` (even empty) and a `Relationships: []` on every table, or
  `@supabase/postgrest-js`'s generic resolution silently collapses every row type to `never` with
  no helpful error at the call site. Keep it in sync with the migrations by hand until the project
  is linked to the Supabase CLI (`supabase gen types typescript` can replace it after that).

## Decisions already made — don't re-litigate

Roles: only Super User / Owner / Staff (not the 7-role RBAC in plan.md §5) — permission-key layer
kept underneath so more roles are a data change later, but only two roles are seeded. Payments:
offline recording only, UPI gets manual owner confirmation, no payment gateway. Tax: explicitly
excluded from MVP — `tax_minor`-style columns are NOT even in this trimmed schema yet (add them
when tax is actually built, per plan.md §12.3's reasoning). No dummy/mock business data anywhere —
every screen must earn its data from a real write path, empty state until then.
