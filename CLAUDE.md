@AGENTS.md

# FitDesk — project state

Gym management SaaS. Full architecture blueprint is in [plan.md](plan.md) — read it before making
structural decisions (tenancy, RLS, money, notifications). This file is the fast-orientation layer:
what's actually built vs. planned, exactly as of the last session.

## Stack

Next.js 16 (App Router, Turbopack) + TypeScript + Tailwind v4, Supabase (Postgres/Auth), deployed
nowhere yet (local dev only). No git repo initialized yet.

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

## What's built (verified working end-to-end in a browser, not just typechecked)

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

## Not built yet

From the original `Gym Owner Dashboard.dc.html` design (imported from Claude Design, project id
`9e939f7d-a209-473d-8365-fee8b5d42f35`, file "Gym Owner Dashboard.dc.html" — re-fetchable via the
`DesignSync` tool if useful for visual reference), only Login/Overview/Members were rebuilt against
real data. Still to build, same pattern (real Supabase queries, no mock data, empty states first):

1. **Payments screen** — transactions list + record-payment flow. Schema exists (`payments` table),
   including the `pending_confirmation` UPI status the design calls for, but no UI yet.
2. **Plans screen** — list + create. `membership_plans` table exists, unused by any UI.
3. **Branches screen** — list + switch. `branches` table exists; the app currently just takes
   `branches[0]` as "current branch" (see `get-session-context.ts`) with no switcher UI.
4. **Roles/Staff screen** — invite staff, assign role. `staff_memberships` table exists; no
   invitation flow, no UI to add a second staff member.
5. **Settings screen** — gym profile, reminder toggles, GST fields (GST is explicitly out of scope
   per plan.md §12.3 — don't build a tax engine, just the toggle groundwork if built at all).
6. **Selling a membership** (`member_subscriptions` insert) — nothing writes to this table yet,
   which means Active/Expiring/Expired tiles will stay at 0 until this exists. This is probably the
   single highest-value next piece — it's what makes the Overview numbers mean anything.
7. Attendance — explicitly deferred to "MVP 2" per user instruction. Do not build unless asked.

## Known gotchas

- **This machine's AVG Antivirus TLS-intercepts HTTPS.** Node needs
  `NODE_EXTRA_CA_CERTS=C:\ProgramData\AVG\Antivirus\wscert.pem` to trust it. The user's shell
  profile sets this already. **If you start the dev server via a tool that spawns a process without
  inheriting the shell environment** (this happened with the Claude Code browser preview tool),
  Supabase calls fail with `AuthRetryableFetchError: fetch failed` / `unable to verify the first
  certificate`, which looks exactly like a wrong-password error from the UI. Always start the dev
  server via a plain Bash background command, not the browser-preview tool's own process spawn, on
  this machine.
- **No git repo yet.** `git status` will say "not a git repository". Initialize if the task needs
  it (e.g., before running `@next/codemod`, which refuses to run without git).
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
