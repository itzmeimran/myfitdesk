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

`.env.example` (committed) documents these three plus the two optional `SEED_DEMO_EMAIL`/
`SEED_DEMO_PASSWORD` overrides for `scripts/seed-demo.mjs`, with placeholder values — copy it to
`.env.local` and fill in the real ones. `.gitignore` blanket-ignores `.env*`, so it carries an
explicit `!.env.example` exception to stay committable; keep both in sync if the required vars
ever change.

Demo login (seeded, no other data): `owner@fitdesk.demo` / `FitDesk-Demo-2026!`

## Run it

```bash
npm run dev
```

If login fails with a generic "email or password doesn't match" but the credentials are right,
check for a TLS interception issue first (see Known gotchas below) before assuming an auth bug.

## What's built

Note on verification: two cloud sessions built most of this with no network egress to Supabase, so
they could only verify via `tsc`/`eslint`/`next build` (noted per-item below where that's still all
that's happened). A follow-up local session then pulled their work and actually ran it against the
live database in a browser. That pass found **three real runtime bugs that all three checks had
missed** (see the "Runtime bugs found by browser-testing" note right after this list) and fixed
them, and confirmed the following genuinely work end-to-end against live data, not just compile:
sign in, add a member, sell a membership (custom, no plan needed), record a cash payment, record a
UPI payment (correctly lands as `pending_confirmation`), confirm a pending UPI payment as owner
(flips to `succeeded`), create a plan, create a second branch, and switch between branches with
each branch's Overview/Members counts genuinely isolated (verified a real 0/0/0/0 on the new branch
while the first branch still showed real numbers). Staff invites, Settings, and self-service signup
are still unverified against live data — they depend on migrations 0002–0004, which were not yet
applied as of this pass (see "Not built yet" below for what that blocks).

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
  This is what makes the Overview tiles (Active/Expiring/Expired) show non-zero numbers. **Verified
  live**: sold a custom 90-day membership, end date computed correctly (`addDaysToIsoDate` is
  inclusive-of-start, i.e. `duration - 1` days added — confirmed against a real calendar, not just
  eyeballed), Active Memberships tile went 0 → 1 on Overview immediately after.
- **Payments** (`src/features/payments/`): record a payment against a member (optionally tied to a
  subscription) from the member detail page — `cash`/`card`/`bank_transfer`/`cheque` post as
  `succeeded`, `upi` posts as `pending_confirmation`. Branch-wide transactions list at
  `/dashboard/payments` with owner-only Confirm/Reject buttons for pending UPI payments (gated in
  the UI by `ctx.role`, enforced server-side by the `payments_confirm_owner` RLS policy either way).
  **Verified live**: cash payment posts `succeeded` immediately; UPI payment posts
  `pending_confirmation`; clicking Confirm as the owner flips it to `succeeded` with `confirmed_at`
  set (checked the raw DB row, not just the UI). Two form bugs found and fixed here — see below.
- **Plans** (`src/features/plans/`, `/dashboard/plans`): list + owner-only create/archive against
  `membership_plans`. Archiving sets `status='archived'` (plans are never hard-deleted, per the
  catalogue/contract separation in plan.md §7.5). **Verified live**: created a Monthly/30-day/₹2,800
  plan, appeared immediately with an Archive action.
- **Branches** (`src/features/branches/`, `/dashboard/branches`): list of the org's branches +
  owner-only create, plus a working switcher (see below). **Verified live**: created a second
  branch, switched to it via its `?branch=` link, and confirmed its Overview/Members genuinely show
  0/0/0/0 — not shared state with the first branch.
- **Branch switcher**: active branch scope lives in the `?branch=` URL search param per plan.md
  §6.4 (owner decision made — URL param over a cookie shortcut). `getSessionContext(requestedBranchId?)`
  (`src/core/auth/get-session-context.ts`) resolves it against the caller's actual branches, falling
  back to the first one for a missing/unknown/forged id. Every `dashboard/**/page.tsx` reads
  `searchParams` and passes `resolveBranchParam(await searchParams)` (`src/core/navigation/branch-param.ts`)
  through — layouts don't receive `searchParams` in this Next.js version (they don't rerender on
  navigation), so `dashboard/layout.tsx` can't resolve it itself. The header branch name/switcher
  and the nav bar were originally `BranchSwitcher.tsx` (a native `<select>`) and `dashboard-nav.tsx`
  (a top link row) — both since replaced (see the nav-chrome and sheet-conversion passes below) by
  `BranchSwitchSheet.tsx` and `dashboard-chrome.tsx`, but the underlying reason is unchanged: both
  are Client Components reading `useSearchParams()`, each wrapped in its own `<Suspense>` in the
  layout with a plausible static fallback. Internal links
  that cross screens (member rows, payments → member detail, the back-link on member detail, "Add a
  member") carry `?branch=` forward by hand; the nav bar carries it automatically. The Branches
  screen also has a per-row "Switch" link. **Verified live** (see Branches above) — the switcher
  itself, the nav links carrying `?branch=` forward, and per-branch data isolation all confirmed
  working.

### Runtime bugs found by browser-testing (all fixed, commit `70e6b6f`)

Both cloud sessions' `tsc`/`eslint`/`next build` were clean the whole time; none of the three caught
these. Worth remembering next time something "passes every check" but hasn't been clicked through:

1. `NAV_ITEMS` was defined and exported from `dashboard-nav.tsx` (a `"use client"` file) and
   imported into `dashboard/layout.tsx` (a Server Component) for its `<Suspense>` fallback.
   Importing a non-component value export across the client boundary doesn't give the Server
   Component the real array back — `NAV_ITEMS.map is not a function` at request time, no build-time
   warning. Fix: plain data that both a Server Component and a Client Component need has to live in
   its own file with no `"use client"` directive — moved to `src/app/dashboard/nav-items.ts`.
2. Three server actions (`sellMembership`, `recordPayment`, `inviteStaff`) validated a conditionally
   -rendered form field with `z.string().optional()`. `FormData.get()` returns `null` for a field
   that isn't in the form at all (not `undefined`), and `.optional()` only accepts `undefined` — so
   every submission where the conditional field was hidden (custom membership, no subscriptions yet,
   inviting an owner) failed with "Invalid input: expected string, received null". Fix: `.nullish()`
   instead of `.optional()` on those three fields. **If you add another conditionally-rendered form
   field anywhere in this app, use `.nullish()` from the start — this bug shape will recur
   otherwise.**
- **Staff invites** (`supabase/migrations/0002_staff_invitations.sql`, `/dashboard/staff`): owner
  invites by email + role (+ branch if role is `staff`), matching plan.md §6.3 — invite-by-link,
  never a generated password. The email itself is sent by
  `supabase.auth.admin.inviteUserByEmail` from `src/app/dashboard/staff/actions.ts`, which lives
  **outside `src/features/**`** specifically so it's allowed to import the service client (this was
  the owner decision flagged in the previous "Not built yet" entry — confirmed, and built as a
  colocated `page.tsx`/`actions.ts`/`InviteStaffForm.tsx` under `dashboard/staff/`, not a bare Route
  Handler, so the form gets the same `useActionState` pending/error UX as every other form in the
  app). A new `staff_invitations` table tracks who was invited to what role/branch and its status
  (`pending`/`accepted`/`revoked`), with a partial unique index so only one pending invite per
  email per org exists at a time. **Everything past sending the email stays inside RLS — no other
  step needs the service client**: `src/app/auth/callback/route.ts` exchanges the PKCE code from
  the invite link for a session (the `@supabase/ssr` clients use PKCE, so this hop is required —
  see the file comment); `/invite/accept` (`src/app/invite/accept/`) then lets the invitee set a
  password and self-inserts their own `staff_memberships` row — a new RLS policy
  (`staff_memberships_insert_via_invite`) permits this only when it exactly matches a pending,
  unexpired invitation addressed to their own JWT email, and a matching `staff_invitations` self-
  select/self-accept policy lets them see and accept their own invitation before they have any org
  membership at all. `staff_memberships` gained an `email` column (denormalized at accept time,
  backfilled for the existing demo owner in the migration) so the Staff screen can show who's who
  without querying `auth.users`, which isn't reachable through PostgREST/RLS anyway. **Known
  limitation, not yet handled**: this only supports inviting an email that has no Supabase Auth
  account yet — `inviteUserByEmail` errors on an already-registered user (surfaced as-is to the
  owner), so a person who needs staff access at a *second* org (plan.md §6.4's "Owner of Org A,
  Staff at Org B") isn't supported by this flow yet. **Also not built**: revoking an existing staff
  member's access (plan.md §6.5) — only pending *invitations* can be revoked so far, not accepted
  memberships. Verified by `tsc`/`eslint`/`next build` only, same network caveat as above, plus this
  flow was never tested against Supabase's actual invite email (no egress) — the redirect URL
  (`{origin}/auth/callback`) also needs to be added to the project's Auth → URL Configuration →
  Redirect URLs allowlist in the Supabase dashboard before invites will work at all; nothing in code
  can do that.
- **Settings** (`supabase/migrations/0003_notification_preferences.sql`, `/dashboard/settings`,
  `src/features/settings/`): owner-only edit of gym profile (name/timezone/currency, straight
  updates on `organizations` — no new table needed, its RLS already allowed owner updates) and two
  reminder toggles (renewal reminders, payment-due reminders) backed by a new
  `notification_preferences` table (one row per org, upserted on save). GST fields intentionally
  **not built** — explicitly out of scope (plan.md §12.3). The toggles only save a yes/no value —
  **owner decision confirmed**: build the groundwork now, no actual sending, since there's no
  notification system yet (no scheduled jobs, no message-sending code) to act on them; the form
  says so on-screen so it doesn't look broken. A non-owner sees the gym profile read-only and no
  reminder section at all. Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as
  the rest of this session's work.
- **Branding**: real favicon/app icon from `Myfitdesk brand logo/assets/` via Next's file
  convention — `src/app/icon.svg` (the barbell mark) and `src/app/apple-icon.png` (iOS home
  screen); the old placeholder `src/app/favicon.ico` is deleted, so `icon.svg` is the only tab
  icon now (fine — SVG favicons are broadly supported, and there was no brand `.ico` to use
  instead). The login page's hand-built "FD" badge + "FitDesk Ops" text is replaced with the real
  `myfitdesk-lockup-dark.png` wordmark (copied to `public/brand/`, rendered via `next/image`).
  Root `<title>` changed from "FitDesk" to "MyFitDesk" to match. Scope was intentionally just the
  favicon and this one login-page logo, not a full text rebrand — the per-org badge in the
  dashboard header still shows the tenant's own initials (that's gym identity, not app branding),
  and in-app copy still says "FitDesk" in a few places (nav, dashboard header). Say the word if
  those should change too.
- **Self-service signup** (`supabase/migrations/0004_gym_signup.sql`, `/signup`,
  `src/features/onboarding/`): a first-time owner signs up with gym name + email + password and
  lands on `/dashboard` with their own org/gym/branch already created. The org/gym/branch/
  owner-membership creation is one atomic step, not four separate inserts from Next.js — a new
  `complete_gym_signup` **SQL function** (`SECURITY DEFINER`, owned by `postgres` so it bypasses
  RLS for this one narrow operation) does all four inserts in a single transaction. This is
  plan.md §18.4's "signup RPC" carve-out, done as an actual Postgres RPC rather than a
  service-role call from application code — no `src/core/db/service-client.ts` import anywhere in
  this feature, so it needed no ESLint boundary exception and lives entirely inside
  `src/features/**`. Guards against an existing member calling it to spawn a second org for
  themselves (single-org assumption, same as everywhere else right now).
  **Flow**: `signUpForGym` (`src/features/auth/actions.ts`) just calls `supabase.auth.signUp()`,
  stashing the gym name in the new user's `user_metadata.pending_gym_name` (this is what survives
  the gap if the Supabase project requires email confirmation — it works from any device, unlike a
  cookie, since it's stored on the user's own account). If a session comes back immediately
  (confirmation off), they're sent straight to `/onboarding/finish`; otherwise the page shows
  "check your email" and `/auth/callback` (already built for staff invites, reused as-is) lands
  them on `/onboarding/finish` once they click the link. That page reads back
  `pending_gym_name`, shows it in an editable field, and `completeGymSignup` calls the RPC on
  submit, then redirects to `/dashboard`. **`getSessionContext()` changed**: an authenticated user
  with zero `staff_memberships` rows used to hard-`throw` (an ugly crash page) — it now
  `redirect("/onboarding/finish")` instead, since "signed in, no membership yet" is now a normal
  mid-onboarding state, not just an error condition. `/onboarding/finish` itself also checks for a
  pending staff invitation first and points there instead, so someone who was invited to an
  existing gym doesn't accidentally create an unrelated second one. Verified by
  `tsc`/`eslint`/`next build` only — same no-egress caveat as the rest of this session's work, and
  this one's especially unverified: it was never run against a real Supabase project, so whether
  the project's actual email-confirmation setting (on vs. off) is handled correctly in practice is
  unconfirmed, and the SQL function itself has never executed for real.

### Design-critique-alignment pass (migration `0005`)

A follow-up session re-fetched the original `Gym Owner Dashboard.dc.html` mockup via `DesignSync`
and diffed every screen against the live build to close richness gaps the first pass left out.
Added, all wired to real data (no fabricated numbers):
- **Overview**: a "Collected this month" card (succeeded-this-month + pending-confirmation sums,
  links to Payments), an "Across branches" strip (only shown with >1 branch), an "Expiring this
  week" list with **Remind** (`wa.me` deep link, no backend needed), **Call** (`tel:` link) and
  **Renew** (links to the member's detail page) actions, and a "Lapsed memberships" card with a
  Review-list link. All computed by `src/features/dashboard/queries.ts`.
- **Payments**: Collected/Pending summary tiles at the top of Transactions (same revenue query).
- **Plans**: a share-of-members progress bar per plan (`countActiveSubscriptionsByPlan`).
- **Member detail**: a lifetime-value figure under payment history.
- **Roles** (renamed from "Staff" in the nav — same route, `/dashboard/staff`): role-description
  cards (Owner/Staff/Trainer, with scope text + permission chips + live per-role headcount) above
  the existing invite flow, matching the design's Roles screen.
- **A third role, `trainer`**: added to `staff_memberships.role`/`staff_invitations.role` (was
  `owner`/`staff` only). Trainers get the same branch-scoped read access as staff on
  members/subscriptions but **no payment access at all** and no write access to
  members/subscriptions (`app.is_owner_or_staff()` gates those in RLS) — matches the design's Roles
  screen copy exactly. Per-member assignment ("sees *assigned* members") isn't built — attendance is
  still deferred to MVP2 — so a trainer currently sees every member on their branch, same as staff.
- **Settings**, expanded gym profile: timings (opens/closes), contact phone/email, street address,
  country→state→city cascading selects with validation (`src/features/settings/geo.ts`, small
  hardcoded India/UAE/Singapore list, mirrors the mockup's), postal code. Plus a third reminder
  toggle (weekly owner digest) and a default-channel picker (WhatsApp/SMS), and a membership-policy
  card (grace period, week-start day) — same "groundwork only, nothing acts on this yet" pattern as
  the original two reminder toggles. An **Account** section was added too: email/role, a real
  **Export member data (CSV)** button (`/dashboard/settings/export-members`, a Route Handler that
  streams the current branch's members as CSV — genuinely functional, not a stub), and Sign out.
- **Explicitly NOT built**, by deliberate decision against the mockup: the mockup's Settings screen
  has a Billing section (GSTIN, invoice prefix, "Show GST on invoices" toggle) — skipped because tax
  is explicitly out of MVP scope (see "Decisions already made" below); reversing that call would
  need `tax_minor`-style schema work that hasn't happened.
- Verified by `tsc`/`eslint`/`next build` only (this environment has no Supabase egress — see Known
  gotchas). Migration `0005_trainer_role_and_gym_profile.sql` has never run against the live
  project; nothing in this pass has been clicked through against real data.

### Navigation-chrome pass: bottom tabs, side drawer, loading skeletons

The design-critique-alignment pass above deliberately replaced the mockup's phone-shaped chrome
(bottom tab bar + hamburger side drawer) with a single desktop top-nav bar, reasoning it was a
correct platform adaptation. The user pushed back — they want the actual chrome the mockup
specifies, not a desktop reinterpretation of it. This pass rebuilds it faithfully instead:
- **Bottom tab bar** (`src/app/dashboard/dashboard-chrome.tsx`, `fixed` to the viewport bottom): 5
  tabs — Overview/Members/Pay/Plans/More — matching `BOTTOM_TABS` in `nav-items.ts`. "More" opens
  the same side drawer as the header's hamburger button, rather than being its own screen.
- **Side drawer**: triggered by a hamburger button now in the header (left of the org badge,
  matching the mockup's position). Full-height dark (`bg-ink`) panel listing all 7 `NAV_ITEMS`
  (Overview through Settings) with glyphs, active-item highlighting (left accent border + subtle
  fill, matching the mockup), and a footer with email/role + sign out. The old horizontal top-nav
  link row (`dashboard-nav.tsx`, this session's own invention, not in the original design) is
  deleted outright rather than kept alongside the new chrome.
- Both live in one Client Component, `DashboardChrome`, specifically so the hamburger button
  (inline in the header) and the bottom bar's "More" tab (a fixed element elsewhere in the DOM) can
  share one `menuOpen` state. It renders as a fragment — position:fixed elements don't care where
  in the DOM tree they sit, so the bottom nav and drawer overlay can be siblings of the hamburger
  button without needing to literally wrap the page content.
- **Known simplification**: the mockup's drawer shows live badges next to Members/Payments (e.g.
  "528", "31"). Those aren't wired up here — computing them needs the *current branch*, and
  `dashboard/layout.tsx` structurally can't read `?branch=` (see the existing branch-switcher
  comments on why layouts don't get `searchParams` in this Next.js version). Doing it right would
  mean either duplicating branch-scoped queries into the layout on every navigation, or a separate
  client-side fetch — judged not worth it for a nav badge; the drawer just shows labels+glyphs.
- **Loading skeletons**: every dashboard route now has a real `loading.tsx` (Next's route-segment
  Suspense convention) using shared shimmer primitives (`src/features/dashboard/components/
  Skeleton.tsx`, `.skeleton-shimmer`/`@keyframes shimmer` in `globals.css`, mirrors the mockup's
  `.iy-sk` shimmer exactly). Before this pass there were zero `loading.tsx` files anywhere, so
  navigating between dashboard screens had no in-between state while the Server Component fetched.
- **Then built in a follow-up pass** (see "Sheet-conversion pass" below): the Add-member wizard,
  Create-plan, Remind, Renew, receipt, and branch-switch sheets flagged above as not-yet-built were
  all converted to match the mockup.

### Sheet-conversion pass: every modal-style flow rebuilt as a bottom sheet

The previous pass flagged that several flows were built as inline/full-page forms instead of the
mockup's bottom sheets. This pass converts all of them, on top of one new shared primitive,
`src/components/Sheet.tsx` (+ `SheetRow`) — a dark backdrop and a panel sliding up from the screen
bottom with an eyebrow/title header, matching the mockup's sheet chrome exactly. Every flow below
is built on it:
- **Add member** (`AddMemberWizard.tsx`, replaces the old `AddMemberForm`): the real 3-step wizard
  from the mockup — Member details → Plan & start → Payment — chaining `createMember` →
  `sellMembership` → `recordPayment` across steps. Both of the first two actions were changed to
  return the created row's id (`memberId`/`subscriptionId`) so the wizard can chain them; this is
  additive (existing callers only read `.error`, unaffected). Unlike every other sheet here, this
  one calls the server actions directly as functions rather than binding them to a `<form action>`,
  so — the one place in this codebase doing that — it has to call `router.refresh()` itself after
  each successful step; form-bound actions get that refresh for free from Next, imperative calls
  don't. "Send welcome message" fires a real `wa.me` deep link after the member is created (no
  backend needed, same pattern as the Overview Remind links). No fabricated "joining fee" line —
  there's no such concept in the schema; the amount field is just editable.
- **Create a plan** (`CreatePlanSheet.tsx`): thin sheet wrapper around the existing `CreatePlanForm`
  (now takes an `onSuccess` callback instead of a bespoke wrapper div).
- **Record a payment** (`RecordPaymentSheet.tsx`) and **Sell/renew a membership**
  (`SellMembershipSheet.tsx`): same wrapper pattern around the existing forms. The member-detail
  page's "Extend {plan}" primary button and "Record a payment"/"Send reminder" secondary row
  replace what used to be two always-visible inline forms.
- **Send reminder** (`RemindSheet.tsx`, shared): WhatsApp/SMS/Call — used from the member-detail
  page. The Overview "Expiring this week" list keeps its own direct Remind/Call links rather than
  opening this sheet, matching the mockup (only the member-detail page's reminder button is a
  3-option sheet there too). **WhatsApp and Call are still device deep links; SMS instead sends a
  real message through MSG91 — see the MSG91 integration section below, added in a later pass.**
- **Receipt** (`ReceiptSheet.tsx`, shared): tapping a payment row (Payments page, member-detail
  payment history) now opens a sheet with the real fields this schema has — status, member, date,
  mode, reference, and covers-period when the payment is tied to a subscription. Deliberately does
  **not** show a fabricated invoice number or "collected by" name — neither exists in this schema —
  and doesn't add "Share receipt"/"Download PDF" buttons the mockup has, since neither is a real
  capability here. On the Payments page this replaces the row's previous "amount links to the
  member" behavior — the whole row now opens the receipt instead, matching the mockup (its
  Transactions rows open a receipt, not the member's profile); Confirm/Reject stay outside the
  sheet's clickable area as sibling buttons, not nested inside it.
- **Switch branch** (`BranchSwitchSheet.tsx`, replaces `BranchSwitcher`'s native `<select>`): the
  full header org-badge/name/branch/chevron block is now one tap target opening a sheet listing
  every branch with live active/expiring counts (`getBranchStrip`, already built for the Overview
  strip — reused here since it doesn't need the *current* branch, just the full branch list, so it
  sidesteps the "layouts can't read `?branch=`" constraint noted elsewhere in this file).
- **Nav-chrome pass's known simplification still applies**: the side drawer still doesn't show live
  Members/Payments badges, for the same reason (needs the current branch, which the layout
  structurally can't read).
- Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as the rest of this file —
  none of these sheets have been clicked through against real data or on a real phone/small
  viewport.

### MSG91 SMS integration

The user has an MSG91 auth key and wants real SMS sending (not just device deep links). Built:
- **`src/core/sms/config.ts`**: server-only, reads `MSG91_AUTH_KEY`/`MSG91_SENDER_ID`/
  `MSG91_RENEWAL_TEMPLATE_ID` from env. Unlike `serverEnv`, all three are optional and the module
  never throws on boot if they're unset — `isSmsConfigured` is `false` and callers surface a clear
  "not configured" error instead of crashing the app. Add real values to `.env.local` (see
  `.env.example`) to turn sending on; never commit them.
- **`src/core/sms/msg91.ts`**: `sendTemplateSms({ mobile, templateId, variables })`, a thin
  server-only wrapper around MSG91's Flow API (`POST control.msg91.com/api/v5/flow/`, `authkey`
  header). India requires transactional SMS to go through a pre-approved **DLT template** — this is
  template-based sending, not free-text. `variables`' keys must exactly match the placeholder names
  configured on the actual MSG91 template.
- **`sendRenewalReminderSms`** (`src/features/members/actions.ts`): looks up the member by id
  (RLS/org-scoped), sends `MSG91_RENEWAL_TEMPLATE_ID` with `{ name, gym }` as the variables. **Not
  hooked into the service client or ESLint's boundary rule** — MSG91 is a plain external HTTP call,
  not Supabase, so this lives inside `src/features/**` like any other action.
- **Wired into `RemindSheet.tsx`**: its "SMS" row now calls `sendRenewalReminderSms` (a real MSG91
  send, works from a desktop browser) instead of opening the phone's own SMS app via an `sms:` deep
  link; WhatsApp and Call are unchanged, still device deep links. Shows a pending/success/error
  state inline in the sheet.
- **Known gap — template not configured yet**: the DLT template ID and its exact approved variable
  names (`name`/`gym` here are placeholders, chosen to match a plausible template shape) haven't
  been supplied yet. Until `MSG91_AUTH_KEY`/`MSG91_SENDER_ID`/`MSG91_RENEWAL_TEMPLATE_ID` are all
  set in `.env.local` and the template's variable names line up with `sendRenewalReminderSms`'s
  `variables: { name, gym }`, the SMS row in `RemindSheet` will show MSG91's "not configured" error
  (or an MSG91-side rejection if the variable names don't match the template). Update the `variables`
  object in `sendRenewalReminderSms` once the real template is known.
- **Not wired elsewhere yet**: Overview's own "Expiring this week" Remind/Call links are unchanged
  (WhatsApp deep link + `tel:`, no SMS option there); staff invites and payment receipts don't send
  SMS. `sendTemplateSms` is a generic reusable sender — extending to those is just another thin
  wrapper action, not a new integration.
- Verified by `tsc`/`eslint`/`next build` only, same no-egress caveat as the rest of this file (this
  environment also has no egress to `control.msg91.com`) — the actual MSG91 API call has never
  executed for real.

## Not built yet

From the original `Gym Owner Dashboard.dc.html` design (imported from Claude Design, project id
`9e939f7d-a209-473d-8365-fee8b5d42f35`, file "Gym Owner Dashboard.dc.html" — re-fetchable via the
`DesignSync` tool if useful for visual reference), every screen in that design
(Login/Overview/Members/Payments/Plans/Branches/Staff/Settings) is now rebuilt against real data
(see "What's built"), including the richness gaps closed in the design-critique-alignment pass
above. Still to build:

1. Attendance — explicitly deferred to "MVP 2" per user instruction. Do not build unless asked.
2. Multi-org staff invites (person already has a Supabase Auth account) and revoking an *accepted*
   staff member's access — see the "Known limitation" note on staff invites above.
3. An actual notification/reminder system (scheduled jobs, sending messages) that the Settings
   toggles could turn on — the toggles just save a preference today, see above.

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
- **Staff invite emails need a Supabase-dashboard config change, not just code.** `inviteUserByEmail`'s
  `redirectTo` (`{origin}/auth/callback`) must be on the project's Auth → URL Configuration →
  Redirect URLs allowlist or Supabase will reject/mishandle the invite link. Only the project owner
  can add this from the Supabase dashboard.
- Next.js 16 renamed `middleware.ts` → `proxy.ts` and the export from `middleware` → `proxy`. This
  project already uses the new convention (`src/proxy.ts`). Don't recreate `middleware.ts`.
- `src/core/db/database.types.ts` is hand-authored, not generated. It must include `Views`,
  `Functions`, `Enums`, `CompositeTypes` (even empty) and a `Relationships: []` on every table, or
  `@supabase/postgrest-js`'s generic resolution silently collapses every row type to `never` with
  no helpful error at the call site. Keep it in sync with the migrations by hand until the project
  is linked to the Supabase CLI (`supabase gen types typescript` can replace it after that).

## Decisions already made — don't re-litigate

Roles: Owner / Staff / Trainer (not the 7-role RBAC in plan.md §5) — permission-key layer kept
underneath so further roles are still just a data change. Trainer was added in the
design-critique-alignment pass (migration `0005`): branch-scoped read access, no payments, no
member/subscription writes. Payments:
offline recording only, UPI gets manual owner confirmation, no payment gateway. Tax: explicitly
excluded from MVP — `tax_minor`-style columns are NOT even in this trimmed schema yet (add them
when tax is actually built, per plan.md §12.3's reasoning). No dummy/mock business data anywhere —
every screen must earn its data from a real write path, empty state until then.
