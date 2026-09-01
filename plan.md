## Technical Architecture & Implementation Blueprint

**Version:** 1.1
**Status:** Approved for implementation
**Audience:** Implementing engineers / coding agents

> A build specification, not a product brief. Where it says MUST, deviation requires an ADR. Where it names a later phase, do not build it now — but do not make it impossible either.

---

## 0. How to read this

1. **§1–§3** are ground rules. Read before writing code.
2. **§4–§8** are load-bearing: tenancy, roles, auth, schema, RLS. These are the only mistakes that force a rewrite.
3. **§9–§17** are domain modules, in build order.
4. **§18–§27** are cross-cutting: app architecture, security, i18n, observability, testing, deploy.
5. **§28–§33** are the decision log, edge cases, and the exact build order.

**Non-negotiable invariants:**

- **I1.** Every tenant-scoped table carries `organization_id`, with RLS **enabled and forced**.
- **I2.** Tenant relationships are enforced by *composite foreign keys*, not by application code and not by RLS alone.
- **I3.** Money is integer minor units + an ISO-4217 code. Never a float.
- **I4.** All timestamps are `timestamptz` (UTC). All *business dates* are `date`, resolved in the **branch's** timezone.
- **I5.** Authorization is checked server-side at one chokepoint on every mutation. Middleware is never the authorization boundary.
- **I6.** Notifications are written to an outbox inside the business transaction and sent by a worker. Never inline.
- **I7.** **The Next.js application never holds a messaging or payment provider credential.** Only Supabase Edge Functions do. (§21.1)
- **I8.** Financial and audit records are never hard-deleted.
- **I9.** Business logic lives in `features/*/services`. Never duplicated in a React component.

---

## 1. MVP scope

**In (Phases 1–5):** organizations, gyms, branches; three roles with per-staff permission toggles; member CRM; membership plans; subscriptions **with custom negotiated pricing**; invoices and offline payment recording **including UPI with manual confirmation**; WhatsApp/SMS/in-app notifications with templates and automation; owner dashboards; audit log.

**Deferred, but designed for:** attendance and check-in (MVP 2), tax/GST engine, member portal and mobile app, online payment gateways and auto-debit, class scheduling, trainer plans, equipment, leads/CRM, marketing campaigns, loyalty, biometric access control, franchise accounting, AI insights.

**The MVP user** is a gym owner in India with 1–5 branches and 200–3,000 members, currently running the business on a WhatsApp group and an Excel sheet. It must be usable by a staff member with low computer literacy on a cheap laptop.

---

## 2. Technology stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | **Next.js 15+, App Router** | Server Components by default. React 19. |
| Language | **TypeScript `strict`** | `noUncheckedIndexedAccess` on. No `any` in `features/**` (lint-enforced). |
| Styling | **Tailwind v4** + **shadcn/ui** | Components owned in-repo. |
| Forms | **react-hook-form** + **zod** | One schema validates client *and* server. |
| Data | **Supabase** — Postgres 15+, Auth, Storage, Edge Functions | |
| DB access | `@supabase/supabase-js` v2 + `@supabase/ssr` | Types via `supabase gen types typescript`. |
| Background work | **pg_cron** + **Edge Functions** (Deno); **pgmq** later | §17 |
| Tables | **TanStack Table** (headless) | Server-side pagination only. |
| Dates | **Luxon** | IANA timezone support is mandatory. |
| Money | **dinero.js v2** or a thin `Money` type | Integer minor units. |
| Phone | **libphonenumber-js** | E.164 at every entry point. |
| i18n | **next-intl** | Locale in the URL. RTL-safe from day one. |
| Testing | **Vitest**, **pgTAP**, **Playwright** | §26 |
| Errors | **Sentry** + structured JSON logs | |
| Hosting | **Vercel** + **Supabase Cloud** | |

**Rejected:** Prisma/Drizzle as the primary access layer (encourages a privileged connection that bypasses RLS, and duplicates the type source of truth). NextAuth (RLS needs `auth.uid()`). tRPC (Server Actions cover it with less machinery).

---

## 3. Hierarchy

```
Platform
└── Organization        ← THE TENANT BOUNDARY. Owns everything below.
    └── Gym             ← A brand / business unit. Branding, plan catalogue.
        └── Branch      ← A physical location. Address, timezone, currency, hours.
```

**Why three levels.** Two (Org → Branch) fails multi-brand: branding, plan catalogues, and member-facing identity differ per brand but share one owner, and flattening forces either duplicate orgs (breaking cross-brand reporting and one login) or a `brand` text column that soon needs its own settings, logo, templates, and catalogue. Four is unnecessary — region is a branch attribute.

**The complexity is hidden, not exposed.** Onboarding creates Organization + Gym + Branch from one form in one transaction. A single-location owner never sees the words "organization" or "branch" until they add a second location. **The schema is always three levels.**

---

## 4. Tenancy — the load-bearing section

### 4.1 Boundary

**The Organization is the one and only tenant boundary.** Billing, data ownership, export, and erasure attach to it. Cross-branch and cross-gym reporting must be possible *within* an org and impossible *across* orgs.

### 4.2 Rule 1 — denormalize `organization_id` everywhere

Every tenant-scoped table carries `organization_id uuid not null`, even when derivable by joining upward. This buys:
1. **Single-hop RLS** — `organization_id = any(app.current_user_org_ids())`. No joins, no recursive policy evaluation.
2. **Tenant-leading indexes**, so the planner never scans another tenant's rows.
3. **One predicate isolates a tenant** for export, deletion, and backfill.

The cost is a redundant column and the obligation to keep it consistent — which Rule 2 removes.

### 4.3 Rule 2 — composite foreign keys

Denormalized tenant keys are dangerous only if they can drift. They cannot, because every child references its parent on **`(parent_id, organization_id)`**.

```sql
create table organizations (
  id uuid primary key default gen_random_uuid(),
  slug citext not null unique,
  legal_name text not null,
  display_name text not null,
  country_code char(2) not null references countries(code),
  default_currency char(3) not null references currencies(code),
  default_timezone text not null,                 -- IANA, e.g. 'Asia/Kolkata'
  default_locale text not null default 'en',
  status org_status not null default 'active',    -- active|suspended|cancelled
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table gyms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  slug citext not null,
  name text not null,
  logo_path text,
  brand_color text,
  settings jsonb not null default '{}'::jsonb,
  status gym_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (organization_id, slug),
  unique (id, organization_id)          -- ← composite-FK target for children
);

create table branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  gym_id uuid not null,
  code text not null,
  name text not null,
  timezone text not null,               -- IANA. MUST NOT be nullable.
  currency char(3) not null references currencies(code),
  country_code char(2) not null references countries(code),
  address_line1 text, address_line2 text,
  city text, state_province text, postal_code text,
  latitude numeric(9,6), longitude numeric(9,6),
  phone_e164 text, email citext,
  upi_vpa text,                         -- branch's UPI id, shown to members (§12.2)
  upi_qr_path text,
  settings jsonb not null default '{}'::jsonb,
  opened_on date, closed_on date,
  status branch_status not null default 'active',   -- active|temporarily_closed|closed
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (gym_id, organization_id)
    references gyms (id, organization_id) on delete restrict,
  unique (organization_id, code),
  unique (id, organization_id)
);
```

Every downstream table repeats it:

```sql
create table members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  primary_branch_id uuid not null,
  ...
  foreign key (primary_branch_id, organization_id)
    references branches (id, organization_id) on delete restrict
);
```

**What this achieves:** attaching a member of Org A to a branch of Org B is *physically impossible* — rejected by the storage engine, not merely blocked by a policy. A bug in a service, a crafted Server Action, a botched migration, a `service_role` script with a typo: all fail with a foreign-key violation. RLS becomes the second line of defence rather than the only one.

The `unique (id, organization_id)` constraints look redundant against the primary key; they are required syntactically as composite-FK targets and are themselves useful for tenant-scoped lookups. **Do not remove them.**

### 4.4 Rule 3 — the tenant key is immutable

```sql
create or replace function app.freeze_tenant_key() returns trigger
language plpgsql as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'organization_id is immutable (table %, row %)', tg_table_name, old.id
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
```

Attached to every tenant table. Moving a branch between orgs is a supervised migration, not an UPDATE.

### 4.5 Schema layout

- **`public`** — business tables. Exposed to PostgREST.
- **`app`** — RLS predicates and internal procedures. **Not** exposed to PostgREST. `revoke all on schema app from anon, authenticated;` then grant `execute` only on the predicates RLS needs.
- **`audit`** — audit log and partitions. Never writable from the client role.
- **`analytics`** — rollups (Phase 5).

Keeping predicates out of the exposed schema means a client cannot call `app.has_permission()` to probe the permission model, nor reach an internal procedure via the auto-generated REST API.

### 4.6 Not tenant-scoped

`countries`, `currencies`, `timezones`, `permissions`, and system `roles` are global reference data — readable by all authenticated users, writable only by migrations. RLS is still enabled with a read-only policy, so nobody forgets.

---

## 5. Roles and permissions

### 5.1 Three roles

| Role | Scope | What it is |
|---|---|---|
| **Super User** (`super_admin`) | Platform | You, the platform operator. Full visibility across every organization, plus platform-level tables. |
| **Gym Owner** (`owner`) | Organization | Owns the business. Full control within their org, including **adding more owners**. |
| **Staff** (`staff`) | Organization *or* a specific branch | Day-to-day operations, standing in for the owner. Capabilities are **toggled per staff member** by the owner. |

There is deliberately no gym-admin, branch-manager, receptionist, trainer, or accountant role. If an owner needs a receptionist who cannot see revenue, they create a Staff member and untick the revenue permissions — no new role, no migration.

### 5.2 Why permission keys still exist underneath

Roles are named bundles of permission strings; authorization code checks *permissions*, never role names.

This is not extra complexity — it is what makes §5.1 work. "Staff, but they can also issue refunds while I'm away" is a checkbox, and "we now need a branch-manager role" is an `INSERT`. The alternative (a `role` enum plus `if (role === 'owner')`) turns both into a migration plus an audit of every branch in the codebase. The cost is one join table.

```sql
create type scope_type as enum ('platform', 'organization', 'branch');

create table permissions (            -- global reference data, seeded by migration
  key text primary key,               -- 'member.create', 'payment.confirm', ...
  category text not null,             -- 'members'|'memberships'|'billing'|'staff'|'settings'|'reports'|'notifications'
  label text not null,
  description text,
  staff_default boolean not null default false   -- ← ticked by default for new Staff
);

create table roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references organizations(id) on delete cascade,  -- NULL = system role
  key text not null,                  -- 'super_admin' | 'owner' | 'staff'
  name text not null,
  scope_type scope_type not null,
  is_system boolean not null default false,
  rank smallint not null,             -- super_admin 100, owner 50, staff 10
  created_at timestamptz not null default now(),
  unique nulls not distinct (organization_id, key)
);

create table role_permissions (       -- the role's baseline set
  role_id uuid not null references roles(id) on delete cascade,
  permission_key text not null references permissions(key) on delete restrict,
  primary key (role_id, permission_key)
);

create table staff_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  role_id uuid not null references roles(id) on delete restrict,
  scope_type scope_type not null,
  scope_id uuid not null,             -- organization_id or branch_id, per scope_type
  employment_status text not null default 'active',   -- active|suspended|ended
  job_title text,
  invited_by uuid references auth.users(id),
  invited_at timestamptz, accepted_at timestamptz,
  starts_on date, ends_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, organization_id, scope_type, scope_id)
);

-- Per-staff-member overrides on top of the role baseline. This is the checkbox UI.
create table staff_permission_overrides (
  staff_membership_id uuid not null references staff_memberships(id) on delete cascade,
  permission_key text not null references permissions(key) on delete restrict,
  granted boolean not null,           -- true = add, false = remove
  set_by uuid not null references auth.users(id),
  set_at timestamptz not null default now(),
  primary key (staff_membership_id, permission_key)
);
```

`scope_id` is polymorphic and cannot carry an FK. A trigger validates that the referenced org or branch exists **in the same organization**, and revalidates on scope deletion. This is the one place the composite-FK guarantee does not reach; the trigger is mandatory.

### 5.3 Default Staff permissions

Ticked by default (`permissions.staff_default = true`): view and create/edit members; sell, renew, freeze, and cancel memberships; view plans; create invoices; record payments; view their branch's member lists and basic operational reports.

**Unticked by default** — the owner grants these deliberately: `payment.confirm` (approve UPI), `payment.refund`, `subscription.override_price` beyond the discount ceiling, `member.delete`, `staff.invite` / `staff.manage`, `settings.manage`, `notification.manage`, `report.revenue`, `audit.read`, `plan.manage`.

The Staff edit screen is a grouped checklist showing exactly these, with the default state pre-selected. Changing a toggle writes a `staff_permission_overrides` row and an audit entry.

### 5.4 Effective permissions

For a target, effective permissions = the role's `role_permissions` baseline, plus `staff_permission_overrides` where `granted = true`, minus overrides where `granted = false` — evaluated only for memberships whose scope **covers** the target (`organization` scope covers every branch in the org; `branch` scope covers that branch). Additive across memberships; no deny rules beyond the per-membership override, because non-monotonic rules are very hard to test.

### 5.5 Where checks happen — three layers, all required

1. **Database (RLS)** — the real boundary. Assume every other layer is compromised.
2. **Server (`authorize()`)** — one chokepoint in every Server Action and Route Handler. Good errors, audit logging, catches mistakes before the DB.
3. **UI** — `<Can permission="payment.refund">` and `usePermissions()`. **Cosmetic only.** Hiding a button is courtesy, not security.

### 5.6 Privilege-escalation guard

A user MUST NOT grant a role of **higher** rank than their own, and MUST NOT grant a permission they do not themselves hold. Enforced in `app.can_grant_role()` and called from **both** the service layer and the `staff_memberships` / `staff_permission_overrides` RLS `WITH CHECK`.

Rank comparison is `<=`, deliberately: an **Owner can create another Owner** (rank 50 → 50), as required. Staff (rank 10) can never create an Owner, and nobody below rank 100 can create a Super User. Super Users are created only by migration or by another Super User.

### 5.7 Super User

The Super User has full read and write access to every organization, via `app.is_super_admin()` appended to every tenant policy.

This is the platform operator's account and the access is intentional. Two safeguards ride along, neither of which limits what you can do:

- **Every super-user action is audited.** Mutations go through the normal row triggers. Reads are audited at the *org-context* level: entering an organization's data writes one `super_admin.org_accessed` audit entry with the org, timestamp, and reason field. Per-row read logging is deliberately not attempted — it would be enormous and useless.
- **Super-user accounts require MFA** once MFA ships, and are listed on a dedicated screen so the set stays small and visible.

If you later hire support staff who should not have blanket access, the upgrade path is a `support_access_grants` table (time-boxed, per-org, audited) checked by `app.has_support_access(org_id)` — an additive change to the same policies, no schema rework.

---

## 6. Authentication

### 6.1 Staff and owners (MVP)

| Capability | Phase | Notes |
|---|---|---|
| Email + password | MVP | Min 10 chars, checked against the HaveIBeenPwned k-anonymity range API. |
| Email verification | MVP | Required before first login completes. |
| Password reset | MVP | Single-use tokens, 1 h expiry. |
| Invitation flow | MVP | §6.3 |
| Session management | MVP | Access token 1 h; refresh-token rotation and reuse detection on. |
| Deactivation | MVP | §6.5 |
| Google OAuth | Post-MVP | |
| TOTP MFA | Post-MVP | **Mandatory** for Super Users and Owners once shipped. |
| SSO / SAML | Future | |

### 6.2 Members

Members do **not** authenticate in the MVP. `members.user_id uuid references auth.users(id)` is nullable, so a member record exists independently of a login.

Phase 6 adds phone-OTP as the primary member auth (Indian members reliably have a phone, unreliably an email). Linking rule: a member row and an auth user link only after OTP proves control of **the exact E.164 number already on the member record**, or after a staff member explicitly links them. Never auto-link on a fuzzy match.

### 6.3 Invitation flow

1. An authorized user creates a `staff_invitations` row: email, role, scope, permission overrides, 7-day expiry, single-use token hash. No `auth.users` row yet.
2. The invitee receives a link, not a password.
3. On accept: an existing `auth.users` row signs in and the membership attaches; otherwise they set a password and the account is created.
4. Accepting creates `staff_memberships` + overrides, writes an audit entry, burns the token.
5. Unaccepted invitations expire and are visible and revocable.

Never create an `auth.users` row with a generated password on someone's behalf — it produces unverified accounts and password-reset support load.

### 6.4 One person, many tenants

`auth.users` is a **person**. All role context is in `staff_memberships`.

- Someone can be Owner of Org A and Staff at Org B: two membership rows, one login.
- With more than one org, show an org picker after login; otherwise route straight through.
- **Active scope lives in the URL, not a cookie.** Deep links are shareable, back/forward works, and authorization is a pure function of the request. A cookie only remembers the last scope to pick a default landing route.
- The same human being also a *member* is a separate `members` row. Independent facts; never conflate them.

### 6.5 Revoking access

MUST: set `employment_status='ended'` + `deleted_at`; `auth.admin.signOut(user_id, 'global')`; revoke invitations they issued; write an audit entry; **preserve** every historical record they created (`created_by` FKs are `on delete restrict`). If they hold no memberships anywhere, disable the auth user; if they still hold one elsewhere, leave it alone.

**Revocation latency:** an unexpired access token still authenticates for up to an hour. This is exactly why §8 puts membership lookups in `SECURITY DEFINER` functions reading live tables instead of JWT claims — authentication may be stale, **authorization never is**. Revocation takes effect on the next query.

---

## 7. Database schema

Conventions everywhere: `id uuid primary key default gen_random_uuid()`; `organization_id uuid not null`; `created_at`/`updated_at timestamptz` (`updated_at` by trigger); `deleted_at` where soft deletion applies; `created_by`/`updated_by uuid references auth.users(id)`; **every unique constraint on a soft-deletable table is partial `where deleted_at is null`**; composite FKs on `(parent_id, organization_id)`; `on delete restrict` by default.

Extensions: `pgcrypto`, `citext`, `btree_gist`, `pg_trgm`, `pg_cron`, `pgmq` (Phase 5), `pgtap` (test envs).

### 7.1 Reference data

`countries` (code PK, name, dial_code, default_currency, default_locale) · `currencies` (code PK, name, symbol, **exponent smallint** — 2 for INR/USD, 0 for JPY, 3 for KWD) · `timezones` (IANA name PK, country_code).

Reading the exponent from a table rather than assuming 2 is what makes multi-currency correct rather than approximately correct.

### 7.2 Tenancy

`organizations`, `gyms`, `branches` (§4.3).

`branch_business_hours` — `(branch_id, day_of_week, opens_at time, closes_at time, is_closed)`. Local wall-clock, interpreted in the branch timezone. Multiple rows per day allowed (morning + evening batches).

`branch_holidays` — `(branch_id, date, name, is_closed, alternate hours)`.

`organization_settings` / `gym_settings` / `branch_settings` — one row per scope, typed columns for known settings plus a `settings jsonb` escape hatch. Inheritance in §9.

### 7.3 Identity and access

`staff_memberships`, `roles`, `permissions`, `role_permissions`, `staff_permission_overrides`, `staff_invitations`, `platform_admins`, `user_profiles` (`user_id` PK → `auth.users`, display name, avatar, locale, phone).

`user_profiles` exists because `auth.users` is owned by Supabase and must not be extended with business columns.

### 7.4 Members

```sql
create table members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  primary_branch_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,   -- null until portal (Phase 6)
  member_code text not null,
  first_name text not null,
  last_name text,
  display_name text generated always as (
    trim(first_name || ' ' || coalesce(last_name,''))) stored,
  phone_e164 text,
  phone_verified_at timestamptz,
  email citext,
  date_of_birth date,
  gender text,                     -- free text with suggested options; never an enum
  photo_path text,
  address jsonb,
  emergency_contact jsonb,         -- {name, relationship, phone_e164}
  joined_on date not null default current_date,
  status member_status not null default 'active',   -- prospect|active|inactive|suspended|left
  source text,                     -- walk_in|referral|campaign|import
  referred_by_member_id uuid,
  assigned_trainer_id uuid,        -- optional; reserved for trainer features
  locale text,
  search_vector tsvector generated always as (...) stored,
  version integer not null default 1,               -- optimistic locking
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid, updated_by uuid,
  deleted_at timestamptz,
  foreign key (primary_branch_id, organization_id)
    references branches (id, organization_id) on delete restrict,
  unique (id, organization_id)
);

create unique index members_org_code_uq on members (organization_id, member_code)
  where deleted_at is null;
create unique index members_org_phone_uq on members (organization_id, phone_e164)
  where deleted_at is null and phone_e164 is not null;
create index members_branch_status_idx on members (organization_id, primary_branch_id, status)
  where deleted_at is null;
create index members_search_idx on members using gin (search_vector);
create index members_name_trgm_idx on members using gin (display_name gin_trgm_ops);
create index members_dob_idx on members (organization_id, (extract(month from date_of_birth)),
  (extract(day from date_of_birth))) where deleted_at is null;   -- birthday campaigns
```

**`member_code`** is unique per **organization** — per-branch codes collide when a member transfers, global codes leak tenant volume. Format is a per-org setting (default `M-00001`), allocated from `document_sequences` (§7.6.1).

**Phone uniqueness is per-org and deliberately soft.** The same person may belong to two unrelated gyms. Within an org a duplicate phone is blocked; a duplicate *name + DOB* raises a "possible duplicate — continue / merge?" warning rather than an error, because family members legitimately share a number. `member_merges` (Phase 3) records survivor/merged IDs so historical references resolve.

**`gender` is free text**, not an enum — an enum needs a migration for every market entered.

`member_branch_access` — `(member_id, branch_id, access_type, valid_from, valid_to)`. `primary_branch_id` is the home branch; this grants additional ones.

`member_notes` — `(member_id, body, visibility: 'all_staff'|'owner_only', author)`.
`member_documents` — §23. `member_tags` + `tags` — segmentation, later used as campaign audiences.

### 7.5 Plans and subscriptions

**The most important separation in the domain model: a `membership_plan` is a catalogue item; a `member_subscription` is a contract. Editing the former MUST NOT alter the latter.**

```sql
create table membership_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  gym_id uuid not null,
  code text not null,
  name text not null,
  description text,
  category plan_category not null default 'membership',   -- membership|addon|personal_training|trial
  duration_unit duration_unit not null,                   -- day|week|month|year
  duration_value integer not null check (duration_value > 0),
  list_price_minor bigint not null check (list_price_minor >= 0),
  currency char(3) not null references currencies(code),
  signup_fee_minor bigint not null default 0,
  grace_period_days integer not null default 0,
  freeze_days_allowed integer not null default 0,
  max_freezes_per_term integer not null default 0,
  min_price_minor bigint,          -- optional floor for negotiated pricing (§7.5.1)
  is_recurring boolean not null default false,            -- reserved, Phase 8 auto-debit
  status plan_status not null default 'active',           -- draft|active|archived
  effective_from date, effective_to date,
  version integer not null default 1,
  ...,
  foreign key (gym_id, organization_id) references gyms (id, organization_id),
  unique (id, organization_id)
);

create table membership_plan_branches (   -- empty ⇒ available at every branch of the gym
  plan_id uuid not null, branch_id uuid not null, organization_id uuid not null,
  price_override_minor bigint,
  primary key (plan_id, branch_id)
);
```

Plans are **never edited destructively**. Changing price or duration archives the row and inserts a new version (`code` stays, `version` increments). Subscriptions keep pointing at the exact version sold.

**7.5.1 Custom pricing — a first-class concept.** Gym members rarely pay the same amount: walk-in rates, referral rates, corporate rates, "my cousin's friend" rates. The plan's price is a *starting point*, not the truth.

```sql
create table member_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  member_id uuid not null,
  branch_id uuid not null,
  plan_id uuid,                     -- NULL allowed: a fully custom, off-catalogue membership
  plan_snapshot jsonb,              -- the plan row at sale time. Immutable.
  category plan_category not null,
  is_custom boolean not null default false,

  start_date date not null,
  original_end_date date not null,
  end_date date not null,           -- moves with freezes/extensions
  grace_until date,
  status subscription_status not null,   -- pending|active|frozen|grace|expired|cancelled

  -- MONEY: list price is what the catalogue said; agreed price is what the member actually pays.
  list_price_minor    bigint not null,
  agreed_price_minor  bigint not null check (agreed_price_minor >= 0),
  discount_minor      bigint generated always as
                        (greatest(list_price_minor - agreed_price_minor, 0)) stored,
  signup_fee_minor    bigint not null default 0,
  tax_minor           bigint not null default 0,     -- always 0 in MVP; see §12.3
  total_minor         bigint not null,
  currency char(3) not null,
  price_override_reason text,
  price_overridden_by uuid references auth.users(id),
  coupon_id uuid,

  sold_by uuid,
  cancelled_at timestamptz, cancellation_reason text,
  previous_subscription_id uuid references member_subscriptions(id),   -- renewal chain
  version integer not null default 1,
  ...
);

-- No two overlapping subscriptions of the same category for one member.
-- An 'addon' (personal training) may legitimately overlap a 'membership'.
alter table member_subscriptions add constraint no_overlapping_terms
  exclude using gist (
    member_id with =,
    category  with =,
    daterange(start_date, end_date, '[]') with &&
  ) where (status in ('pending','active','frozen','grace') and deleted_at is null);

create index ms_expiry_idx on member_subscriptions (organization_id, end_date)
  where status in ('active','grace');
create index ms_member_idx on member_subscriptions (member_id, start_date desc);
```

Rules for custom pricing:
- The sale form pre-fills `agreed_price_minor` from the plan (or branch override) and it is **freely editable**. `start_date` and `end_date` are editable too, so a "3 months + 10 free days" deal is expressible without inventing a plan.
- `plan_id` may be **NULL** with `is_custom = true` for a fully bespoke membership. `plan_snapshot` then holds the hand-entered terms. This is what stops staff from polluting the catalogue with one-off plans.
- Discount is **derived, not entered** — staff type the price the member pays, which is how they actually think, and the system computes the discount for reporting.
- `subscription.override_price` gates the field. A branch/org setting `max_discount_percent_without_approval` lets an owner allow staff to discount up to, say, 10% and require an owner for more. Overrides beyond the ceiling are blocked for staff lacking the permission.
- `price_override_reason` is required when `agreed_price_minor <> list_price_minor`, and the change is audited. Six months later "why is this member paying ₹1,200?" has an answer.
- Every revenue report uses `agreed_price_minor`. A separate **Discounts given** report groups by staff member and reason — the report an owner actually wants.

`subscription_freezes` — `(subscription_id, freeze_from, freeze_to, days_credited, reason, approved_by, status)`. Freezing never edits `original_end_date`; it appends a row and recomputes `end_date = original_end_date + sum(days_credited)`. Deterministic, reversible, auditable.

`subscription_status_history` — every transition with actor, reason, timestamp.

`coupons` / `coupon_redemptions` — code, type, value, validity, max redemptions, per-member limit, applicable plans/branches. Redemption inserts in the same transaction as the subscription, with a unique constraint enforcing per-member limits.

### 7.6 Billing

```sql
create table invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  member_id uuid not null,
  invoice_number text not null,
  invoice_date date not null,
  due_date date,
  status invoice_status not null,      -- draft|issued|partially_paid|paid|void|written_off
  currency char(3) not null,
  subtotal_minor bigint not null,
  discount_minor bigint not null default 0,
  tax_minor bigint not null default 0,          -- always 0 in MVP; column exists so
                                                -- adding GST later is not a data migration
  total_minor bigint not null,
  amount_paid_minor bigint not null default 0,
  amount_due_minor bigint generated always as (total_minor - amount_paid_minor) stored,
  billing_snapshot jsonb not null,     -- member + branch details AT ISSUE TIME
  notes text, void_reason text, voided_at timestamptz,
  version integer not null default 1,
  ...,
  unique (organization_id, invoice_number)
);

create table invoice_line_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  organization_id uuid not null,
  line_type text not null,             -- membership|signup_fee|addon|adjustment
  subscription_id uuid,
  description text not null,
  quantity numeric(10,2) not null default 1,
  unit_price_minor bigint not null,
  discount_minor bigint not null default 0,
  tax_minor bigint not null default 0,          -- 0 in MVP
  total_minor bigint not null,
  sort_order smallint not null default 0
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  member_id uuid not null,
  invoice_id uuid,                     -- nullable: advances / on-account payments exist
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  method payment_method not null,      -- cash|upi|card|bank_transfer|cheque|online|adjustment
  status payment_status not null,      -- pending_confirmation|succeeded|failed|cancelled
                                       --   |refunded|partially_refunded
  paid_at timestamptz not null default now(),
  reference text,                      -- UPI UTR / cheque no / terminal slip
  proof_path text,                     -- optional screenshot in the payment-proofs bucket
  confirmed_by uuid references auth.users(id),        -- §12.2
  confirmed_at timestamptz,
  rejection_reason text,
  provider text,                       -- null for offline; 'razorpay'|'stripe' later
  provider_payment_id text,
  provider_metadata jsonb,
  recorded_by uuid,
  idempotency_key text,
  ...,
  unique (provider, provider_payment_id),
  unique (organization_id, idempotency_key)
);
create index payments_pending_idx on payments (organization_id, branch_id, paid_at)
  where status = 'pending_confirmation';

create table refunds (
  id uuid primary key, organization_id uuid not null,
  payment_id uuid not null references payments(id),
  amount_minor bigint not null, currency char(3) not null,
  reason text not null, status text not null,
  approved_by uuid not null, provider_refund_id text, ...
);

create table payment_provider_events (   -- webhook inbox; built now, used from Phase 8
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  event_type text not null,
  payload jsonb not null,
  signature_verified boolean not null,
  organization_id uuid,
  processed_at timestamptz, processing_error text,
  attempts integer not null default 0,
  received_at timestamptz not null default now(),
  unique (provider, provider_event_id)   -- ← the entire duplicate-webhook defence
);
```

**7.6.1 Sequential document numbering.**

```sql
create table document_sequences (
  organization_id uuid not null,
  branch_id uuid not null,
  doc_type text not null,          -- 'invoice'|'receipt'|'member_code'
  period_key text not null,        -- 'FY2026-27' | 'ALL'
  prefix text not null,
  next_value bigint not null default 1,
  padding smallint not null default 5,
  primary key (organization_id, branch_id, doc_type, period_key)
);
```

Allocate with `update ... set next_value = next_value + 1 ... returning next_value - 1`, **inside the same transaction as the invoice insert**. The row lock serializes issuance per branch/type/period. Postgres sequences skip numbers on rollback, which is why this table exists rather than a `SEQUENCE`. Gaplessness is not yet a legal requirement (no GST invoicing in the MVP) but becomes one when tax is added — building it now costs nothing and avoids renumbering history later.

**Money rules (mandatory):** integers in minor units, always paired with a currency; exponent from the `currencies` table; totals computed and stored server-side, never trusted from the client; rounding half-up at the *line* level with lines summing to the total (never round the total independently — the two disagree by a rupee and the owner will notice); cross-currency reporting snapshots an `fx_rate`.

### 7.7 Notifications

`notification_templates`, `notification_event_configs`, `notification_messages` (outbox), `notification_delivery_events`, `member_communication_preferences`, `org_notification_providers`, `org_message_quotas`, `notification_campaigns` (Phase 5). Definitions in §15.

### 7.8 Audit

`audit.audit_logs`, monthly-partitioned. §17.

### 7.9 Attendance (MVP 2 — schema reserved, not built)

Design retained in §13 so the MVP does not foreclose it. No tables are created in the MVP.

### 7.10 Platform / SaaS billing (Phase 8 — schema reserved)

`platform_plans`, `platform_subscriptions`, `platform_usage_counters`, `organization_entitlements`.

**Flagged as a gap in the original brief:** it specified how gyms bill *their members* but not how the platform bills *the gyms*. Entitlement checks (max branches, max members, **message quota**) must be enforceable server-side before pricing is announced, so `organization_entitlements` is read by the service layer from Phase 1 (defaulting to unlimited) and the check sites already exist. The message quota is the urgent one — see §21.2.

---

## 8. Row Level Security

### 8.1 Baseline for every table

```sql
alter table public.<t> enable row level security;
alter table public.<t> force row level security;   -- applies to table owners too
revoke all on public.<t> from anon, authenticated;
grant select, insert, update on public.<t> to authenticated;   -- delete granted selectively
```

`FORCE` matters: without it the table owner bypasses RLS, and a migration script or misconfigured connection silently sees everything. **Default deny** — a table with RLS enabled and no policy returns zero rows. Every new table starts there and earns its policies.

### 8.2 Predicate functions

All in schema `app`, all `stable security definer` with a pinned `search_path`. `STABLE` lets Postgres evaluate them **once per query** rather than once per row.

```sql
create or replace function app.current_user_org_ids()
returns uuid[] language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct organization_id), '{}'::uuid[])
  from public.staff_memberships
  where user_id = (select auth.uid())
    and employment_status = 'active'
    and deleted_at is null
    and (starts_on is null or starts_on <= current_date)
    and (ends_on   is null or ends_on   >= current_date)
$$;

create or replace function app.current_user_branch_ids()
returns uuid[] language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct b.id), '{}'::uuid[])
  from public.branches b
  join public.staff_memberships m
    on m.user_id = (select auth.uid())
   and m.employment_status = 'active'
   and m.deleted_at is null
   and (   (m.scope_type = 'organization' and m.scope_id = b.organization_id)
        or (m.scope_type = 'branch'       and m.scope_id = b.id))
  where b.deleted_at is null
$$;

-- role baseline + per-staff overrides, in one place
create or replace function app.has_permission(
  p_org uuid, p_permission text, p_branch uuid default null)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select app.is_super_admin() or exists (
    select 1
    from public.staff_memberships m
    left join public.role_permissions rp
           on rp.role_id = m.role_id and rp.permission_key = p_permission
    left join public.staff_permission_overrides o
           on o.staff_membership_id = m.id and o.permission_key = p_permission
    where m.user_id = (select auth.uid())
      and m.organization_id = p_org
      and m.employment_status = 'active'
      and m.deleted_at is null
      and coalesce(o.granted, rp.permission_key is not null)   -- override wins over baseline
      and (
        p_branch is null
        or m.scope_type = 'organization'
        or (m.scope_type = 'branch' and m.scope_id = p_branch)
      )
  )
$$;

create or replace function app.is_super_admin()
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1 from public.platform_admins
                 where user_id = (select auth.uid()) and revoked_at is null)
$$;
```

`revoke execute on all functions in schema app from anon, authenticated;` then grant execute only on the predicates RLS needs. The `app` schema is **not** in PostgREST's exposed schemas.

**Two mandatory performance rules:**
1. Always `(select auth.uid())`, never bare `auth.uid()`. The subquery form is hoisted into an InitPlan and evaluated once; the bare call runs per row and is the most common cause of slow RLS in Supabase.
2. Prefer `col = any(app.current_user_branch_ids())` over an `EXISTS` against `staff_memberships`. One `STABLE` call per query, then a cheap array test per row.

**Why functions and not JWT claims.** Custom claims are faster but go stale for the token lifetime — a fired employee keeps their permissions for an hour. Live lookups make revocation immediate. If profiling later shows the lookups are hot, cache *org membership* (rarely changing) in a claim and keep *permissions* live. Record the trade-off in an ADR first.

### 8.3 Policy matrix

`OWN` = `organization_id ∈ current_user_org_ids()`. `BR` = `branch_id ∈ current_user_branch_ids()`. `P(x)` = `has_permission(organization_id, 'x', branch_id)`. Every policy also passes for `app.is_super_admin()`.

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `organizations` | OWN | signup RPC only | `P(settings.manage)` | ✗ (status change only) |
| `gyms` | OWN | `P(gym.manage)` | `P(gym.manage)` | ✗ soft only |
| `branches` | OWN **and** BR | `P(branch.manage)` | `P(branch.manage)` + BR | ✗ soft only |
| `staff_memberships` | OWN **and** `P(staff.read)`; **plus** always own rows | `P(staff.invite)` **and** `app.can_grant_role(...)` | same + rank guard | ✗ soft only |
| `staff_permission_overrides` | as memberships | `P(staff.manage)` + must hold the permission being granted | same | `P(staff.manage)` |
| `roles` / `role_permissions` | OWN or system rows | `P(staff.manage)`, non-system only | same | same |
| `members` | OWN + BR + `P(member.read)` | `P(member.create)` + BR | `P(member.update)` + BR | ✗ soft only |
| `member_notes` | as members, plus `visibility='all_staff'` or `P(member.notes.manage)` | `P(member.update)` | author or `P(member.notes.manage)` | ✗ |
| `membership_plans` | OWN | `P(plan.manage)` | `P(plan.manage)` | ✗ archive only |
| `member_subscriptions` | OWN + BR + `P(subscription.read)` | ✗ **RPC only** | `P(subscription.update)` | ✗ |
| `subscription_freezes` | as subscriptions | `P(subscription.freeze)` | `P(subscription.freeze)` | ✗ |
| `invoices` | OWN + BR + `P(invoice.read)` | ✗ **RPC only** | `P(invoice.update)`, draft only | ✗ void only |
| `invoice_line_items` | via invoice | ✗ RPC only | ✗ draft only | ✗ |
| `payments` | OWN + BR + `P(payment.read)` | `P(payment.record)` + BR | `P(payment.confirm)` for status; `P(payment.update)` for notes | ✗ |
| `refunds` | OWN + `P(payment.refund)` | `P(payment.refund)` | ✗ | ✗ |
| `payment_provider_events` | super admin only | `service_role` only | `service_role` only | ✗ |
| `notification_messages` | OWN + `P(notification.read)` | ✗ RPC/service only | `service_role` only | ✗ |
| `notification_templates` | OWN | `P(notification.manage)` | `P(notification.manage)` | ✗ archive |
| `org_notification_providers` | **credentials column never selectable** — see §21.1 | `P(notification.manage)` | `P(notification.manage)` | ✗ |
| `audit.audit_logs` | OWN + `P(audit.read)` | trigger / `service_role` only | ✗ **no one** | ✗ **no one** |
| reference tables | all authenticated | ✗ | ✗ | ✗ |

Rows marked **RPC only** have no INSERT policy. Creation goes through a `SECURITY DEFINER` function performing the whole multi-step validation in one transaction (permission, overlap, price ceiling, sequence allocation, invoice + lines + audit + outbox). A partial write there is a data-integrity bug, so the client is never handed the pieces.

`DELETE` is granted almost nowhere. Deletion is `update ... set deleted_at = now()`, and SELECT policies filter `deleted_at is null` for everyone without `record.read_deleted`.

### 8.4 How specific attacks fail

**IDOR** — `GET /members/<uuid from another org>`. The SELECT policy adds the org predicate; the row does not exist as far as the query is concerned. The API returns 404, never 403, so the response does not confirm the ID exists.

**Cross-tenant write by ID substitution** — three independent failures: the RLS `WITH CHECK` on branch access; the composite FK `(primary_branch_id, organization_id) → branches(id, organization_id)`; and the service deriving `organization_id` from the session. **Rule: `organization_id` is never accepted as an input parameter anywhere.**

**Cross-branch access** — `current_user_branch_ids()` returns only covered branches.

**Privilege escalation** — `can_grant_role()` enforced in both the `WITH CHECK` and the service, comparing rank and requiring the grantor to already hold every permission granted. Staff (rank 10) cannot mint an Owner (50); nobody but a Super User creates a Super User.

**Stolen anon key** — public by design, grants nothing without a valid JWT.

**Leaked `service_role` key** — total compromise, so: server env only, imported only from `import 'server-only'` modules, blocked from `features/**` by lint, never in `NEXT_PUBLIC_*`, CI greps the client bundle for it. §21.

---

## 9. Settings inheritance

Resolution, most specific wins: **Branch → Gym → Organization → Platform default.**

`app.resolve_setting(p_branch_id, p_key)` returns the first non-null value up the chain, mirrored by `resolveSetting()` in TS. Three tables, one row per scope, `null` meaning "inherit".

The UI must **always show the effective value and its source** ("Inherited from IronWorks") with "Override here" / "Reset to inherited". A settings screen showing a blank field where a value is actually inherited is how gyms end up sending 2 AM WhatsApp messages.

**Never inherited (branch-level, `not null`):** timezone, currency, country, address, business hours, UPI VPA.
**Org-level:** legal details, notification provider config, default locale, discount ceiling.
**Gym-level:** branding, plan catalogue, template bodies.
**Branch-level:** hours, holidays, reminder send times, receipt footer.

---

## 10. Members

**Lifecycle:** `prospect → active → (inactive | suspended) → left`, with `left → active` on rejoin. Status is derived from subscriptions **by a scheduled job**, not computed on read, so it can be indexed and reported on.

**Branch transfer** is an operation, not an UPDATE: insert a `member_branch_transfers` row, then update `primary_branch_id`. **Historical data does not move** — invoices stay attached to the branch that issued them. Branch revenue must never retroactively change because a member moved; that is an accounting error, and it is why `invoices` carries its own `branch_id` rather than resolving it through the member. The active subscription follows the member; if pricing differs at the destination, prompt for an adjustment or an explicit "honour existing price".

**Multi-branch members** get `member_branch_access` rows.

**Deletion** — §28. Default is deactivate.

**CSV import** (Phase 3, high commercial value): preview → commit against a staging table, with per-row validation, phone normalization, duplicate detection, and a rollback token. Every gym switching from an incumbent needs this on day one of their evaluation.

---

## 11. Memberships

**Selling** is one RPC, `app.create_subscription(...)`, in a single transaction: permission check → plan availability at branch → **price-override authorization** (§7.5.1) → overlap check via the `EXCLUDE` constraint → coupon validation and redemption → subscription row with `list_price_minor` and `agreed_price_minor` → invoice + lines with an allocated number → optional payment row → status-history row → **outbox rows for welcome and receipt** → audit entry. Any failure rolls back everything. This is why the client has no INSERT policy on these tables.

**Renewal** creates a *new* subscription linked by `previous_subscription_id`; it never extends the old one. The renewal form pre-fills `agreed_price_minor` from the **previous subscription**, not the plan — a member on a negotiated rate keeps it unless someone deliberately changes it, which is the behaviour owners expect. Renewal before expiry starts at `old.end_date + 1 day`; after expiry it starts today by default, with an override.

**Grace period** — after `end_date`, status moves to `grace` until `grace_until`; the member appears in "pending renewal"; the daily job moves them to `expired`.

**Freeze** — records a freeze row and recomputes `end_date` from `original_end_date` plus credited days, bounded by the plan's `freeze_days_allowed` and `max_freezes_per_term`.

**Cancellation** — status + `cancelled_at` + reason. Never deletes.

**Concurrency** — every mutation reads `version` and writes `version + 1` with `where version = $expected`, surfacing "this record changed, reload" on zero rows. Two staff renewing the same member simultaneously produce one renewal and one clear message, not two invoices.

**Status transitions run in the branch timezone.** A membership ending `2027-03-31` expires at `2027-04-01 00:00` *Asia/Kolkata*. Because `end_date` is a `date` and not a `timestamptz`, DST cannot shift it.

---

## 12. Payments (MVP: offline)

### 12.1 Flow

Staff issue an invoice and record a payment against it with a method and reference. Methods: **cash, UPI, card, bank transfer, cheque, adjustment**. Cash and card record as `succeeded` immediately.

### 12.2 UPI with manual owner confirmation

UPI is the dominant method in India and the money arrives in the owner's own bank account, not through the platform. So the platform's job is to **track the claim and let the owner confirm it**, never to assert that money moved.

1. The branch's UPI VPA and QR (from `branches.upi_vpa` / `upi_qr_path`) are shown on the collect-payment screen for staff to display.
2. Staff record the payment with `method = 'upi'`, the amount, and the **UTR / reference**, optionally attaching a screenshot to the private `payment-proofs` bucket. The row is created with `status = 'pending_confirmation'`.
3. While pending, the invoice's `amount_paid_minor` is **not** incremented — it still shows as due. A branch setting `activate_membership_before_upi_confirmation` (default **on**, because refusing entry over a pending confirmation loses customers) decides whether the membership activates immediately.
4. A **Pending UPI confirmations** screen lists them with member, amount, UTR, proof, who recorded it, and how long it has been waiting. The owner (or a staff member granted `payment.confirm`) checks their bank app and clicks **Confirm** or **Reject**.
5. Confirm → `status = 'succeeded'`, `confirmed_by`/`confirmed_at` set, invoice totals updated, receipt notification enqueued, audit entry written. Reject → `status = 'cancelled'` with a reason; the invoice stays due and the member is optionally notified.
6. A reminder notification fires to the owner if confirmations have been pending beyond a configurable threshold (default 24 h), so money is not left unreconciled.

Only `payment.confirm` holders see the confirm/reject actions — that permission is **off by default** for Staff, which is the point: staff record, the owner confirms.

Phase 8 can auto-confirm by matching UTRs against a payment-gateway or bank-statement feed. The state machine does not change; an automated confirmer simply replaces the human one.

### 12.3 Tax — deliberately excluded from the MVP

No tax engine, no `tax_rates` table, no GST split, no HSN/SAC, no place-of-supply logic. Every `tax_minor` column exists and stays `0`, and every total is computed as if tax were zero.

**This is a scope decision, not a schema decision.** The columns cost nothing empty, and their presence means adding GST later is a new table plus a computation change — never an `ALTER TABLE` on rows that already represent real money. Invoices issued in the MVP will correctly show no tax; they are not retroactively re-taxed when the engine arrives.

When tax is added, the shape is known: a `tax_rates` table with a `components jsonb` (CGST+SGST intra-state vs IGST inter-state), the rate **snapshotted onto each line item** at issue time, `tax_code` per line for HSN/SAC, and fiscal-year invoice numbering periods (already supported by `document_sequences.period_key`).

### 12.4 Gateway integration (Phase 8) adds code, not migrations

```ts
interface PaymentProvider {
  readonly key: 'razorpay' | 'stripe' | 'manual';
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  verifyWebhook(rawBody: Buffer, headers: Headers): Promise<VerifiedEvent>;
  refund(input: RefundInput): Promise<RefundResult>;
  fetchPayment(providerPaymentId: string): Promise<ProviderPayment>;
}
```

**Webhook handling, fixed and non-negotiable:** read the **raw** body and verify the signature, rejecting unsigned requests with 401 before parsing → `insert ... on conflict (provider, provider_event_id) do nothing`; zero rows inserted means a replay, so return **200** and stop (an error makes the provider retry forever) → return 200 *now*, process asynchronously → processing is idempotent and re-runnable with a status guard → a daily job reconciles provider transactions against local records.

**Never trust a client-side "payment succeeded" callback.** The redirect updates the UI; only the webhook or a server-side fetch changes `payments.status`.

---

## 13. Attendance — MVP 2 (design retained, not built)

Deferred at the user's direction: it is unclear whether check-in tracking fits Indian gym operations, and building it now risks an unused module shaping the schema around it.

**Nothing in the MVP forecloses it.** When built, the design is:

- `attendance_events` — `(organization_id, branch_id, member_id, subscription_id, check_in_at timestamptz, check_out_at, business_date date, method, recorded_by, device_id, is_guest_visit)`.
- **`business_date` MUST be derived from the branch timezone by a `BEFORE INSERT` trigger**, never from UTC: `new.business_date := (new.check_in_at at time zone tz)::date`. An 11:30 PM check-in in Kolkata is 18:00 UTC the same day; a 5:30 AM check-in is 00:00 UTC the same day. Deriving the date in UTC misfiles roughly a fifth of all check-ins at an Indian gym. This is why `branches.timezone` is `not null` from day one **even though attendance is deferred**.
- Recording goes through `app.record_check_in(...)`, validating member active → branch access → active/grace subscription → not frozen → not a duplicate (open session, or within `min_checkin_interval_minutes`) → branch open. It returns a **structured result**, not an exception: `{ allowed, reason, member_summary, warnings[] }`, so the screen can say "membership expired 3 days ago — renew?" and offer the fix inline. An HTTP error code is a useless answer at a busy front desk.
- QR: the **branch** displays a rotating signed code (30-second window) that the member's app scans — not a static member QR, which can be screenshotted and shared to fake attendance from home.
- Attendance is recorded against the branch where it physically happened, with `is_guest_visit` when it is not the home branch.
- The table is the fastest-growing in the system (a 3,000-member gym generates ~700k rows in five years). Create it partition-ready — monthly range partitioning on `check_in_at`, no unique index omitting the partition key, no FK pointing *at* it.

---

## 14. Notifications — architecture

### 14.1 The abstraction

Business logic never names a provider. It emits a **domain event**; the notification module decides channel, template, timing, and provider.

```
Business service
  → notify(event, ctx)                       ← writes outbox rows, same transaction
      → resolve event config (branch → gym → org inheritance)
      → resolve recipient preferences + opt-outs + quiet hours
      → resolve template (event × channel × locale)
      → render (strict allowlist substitution)
      → check org message quota (§21.2)
      → INSERT notification_messages (status='queued', dedupe_key=...)
[COMMIT]
  → dispatcher EDGE FUNCTION (cron)          ← the ONLY code holding provider credentials
      → claim batch → provider registry → provider.send() → update status
      → provider webhook → notification_delivery_events → update status
```

```ts
export interface NotificationProvider {
  readonly key: string;               // 'gupshup_wa' | 'meta_wa' | 'msg91_sms' | 'twilio_sms'
  readonly channel: Channel;          // 'whatsapp' | 'sms' | 'email' | 'in_app'
  readonly capabilities: {
    supportsTemplates: boolean;       // WhatsApp: pre-approved templates only
    supportsMedia: boolean;
    supportsDeliveryReceipts: boolean;
    maxBodyLength: number;
  };
  send(msg: OutboundMessage): Promise<SendResult>;   // MUST NOT throw for provider errors
  parseWebhook(req: Request): Promise<DeliveryEvent[]>;
  healthCheck(): Promise<boolean>;
}
```

`send` returns a discriminated result — `{ ok: true, providerMessageId }` or `{ ok: false, errorCode, retryable, retryAfterMs }` — so retry policy is decided from data, not by catching exceptions and guessing.

**Provider selection** is per-org, per-channel, with an ordered fallback chain in `org_notification_providers`. Adapters at launch: **Gupshup** and **Meta WhatsApp Cloud API**; **MSG91** and **Twilio** (SMS); **Resend** (email, auth mail only); an **in-app** provider; and a **mock** provider for dev and tests.

### 14.2 Events

`member.created` · `subscription.created` · `subscription.expiring` (T-15/-7/-3/-1, configurable) · `subscription.expired` · `subscription.renewed` · `subscription.frozen`/`.unfrozen` · `subscription.cancelled` · `trial.ending` · `payment.recorded` · **`payment.pending_confirmation`** (to the owner) · `payment.confirmed` · `payment.rejected` · `payment.due` · `invoice.issued` · `member.birthday` · `member.anniversary` · `staff.invited` · `announcement.broadcast` · `campaign.custom`.

Each key is a row in `notification_events` declaring its template variables, so the editor offers a validated picker rather than letting staff type `{{membrship_name}}`.

### 14.3 Configuration

```sql
create table notification_event_configs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  scope_type scope_type not null,
  scope_id uuid not null,
  event_key text not null references notification_events(key),
  is_enabled boolean not null default true,
  channels text[] not null,            -- ordered: ['whatsapp','sms']
  fallback_mode text not null default 'on_failure',   -- on_failure | always | none
  offset_days integer,                 -- scheduled events; negative = before
  send_at_local time,                  -- branch-local, e.g. 10:00
  quiet_hours_start time, quiet_hours_end time,
  unique (scope_type, scope_id, event_key, coalesce(offset_days, 0))
);
```

Resolution follows §9. "Expiry via WhatsApp + SMS" is `channels: ['whatsapp','sms']` with `fallback_mode: 'on_failure'`.

`notification_templates` — `(scope_type, scope_id, event_key, channel, locale, subject, body, provider_template_name, provider_template_status, dlt_template_id, variables jsonb, version, status)`. Rendering uses a **strict allowlist** substitution (Handlebars subset, no expressions, no helpers) — never `eval`, never a general template engine on user input.

**WhatsApp reality that shapes the UI:** templates must be pre-registered and approved by Meta, categorised utility vs marketing (different pricing and opt-in rules), and free-form messages are only allowed inside a 24-hour window after the member messages the business. So the dispatcher **refuses to send an unapproved template** and falls back to SMS, and the editor shows approval state prominently.

**Indian SMS reality:** transactional SMS requires TRAI **DLT** registration of the entity, the sender header, and each template. `org_notification_providers` carries `sender_id`, templates carry `dlt_template_id`, and the same refuse-and-fall-back rule applies. Skipping this means SMS silently fails in production for every Indian customer — a launch blocker, not a detail. **Start registration in Phase 1**; the lead time is weeks.

### 14.4 Preferences and consent

`member_communication_preferences` — `(member_id, channel, transactional_opt_in, marketing_opt_in, opted_out_at, opt_out_source, consent_captured_at, consent_evidence jsonb)`.

**Marketing** requires explicit opt-in. **Transactional** (receipt, expiry, account) is sent unless the member opts out of that channel. Opt-out is honoured immediately and permanently. Consent is recorded with timestamp, source, and evidence for DPDP defensibility. Quiet hours are enforced in **branch-local** time by deferring `scheduled_for`, never by dropping the message.

---

## 15. Notification reliability

### 15.1 The outbox

```sql
create table notification_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid,
  event_key text not null,
  channel text not null,
  recipient_member_id uuid,
  recipient_user_id uuid,
  recipient_address text not null,     -- E.164 or email, resolved at enqueue time
  locale text not null default 'en',
  template_id uuid,
  rendered_subject text,
  rendered_body text not null,
  payload jsonb,
  status message_status not null default 'queued',
    -- queued|scheduled|sending|sent|sent_unconfirmed|delivered|read|failed|cancelled|suppressed
  scheduled_for timestamptz not null default now(),
  attempts smallint not null default 0,
  max_attempts smallint not null default 5,
  next_attempt_at timestamptz,
  provider_key text,
  provider_message_id text,
  error_code text, error_message text,
  cost_minor bigint, cost_currency char(3),
  dedupe_key text not null,
  parent_message_id uuid references notification_messages(id),   -- fallback chain
  created_at timestamptz not null default now(),
  sent_at timestamptz, delivered_at timestamptz, failed_at timestamptz
);

create unique index nm_dedupe_uq on notification_messages (organization_id, dedupe_key);
create index nm_due_idx on notification_messages (status, scheduled_for)
  where status in ('queued','scheduled');
create index nm_retry_idx on notification_messages (next_attempt_at)
  where status = 'failed' and attempts < max_attempts;
```

**The transactional outbox is the core reliability decision.** Rows are inserted in the *same transaction* as the business change. If it commits, the message will be sent; if it rolls back, no orphan exists. A provider outage delays messages, never loses them, and never fails a membership sale.

**`dedupe_key` is the idempotency guarantee** — deterministic, e.g. `subscription_expiring:{subscription_id}:{offset_days}:{target_date}` or `payment_receipt:{payment_id}`. A cron running twice, a retried Edge Function, an operator re-running a backfill: all collide on the unique index and insert nothing. This is what prevents "the gym sent 400 members the same reminder five times".

### 15.2 Dispatcher

Runs every minute (pg_cron → Edge Function).

1. Claim a batch: `update ... set status='sending' where id in (select id ... where status in ('queued','scheduled') and scheduled_for <= now() order by scheduled_for limit 100 for update skip locked) returning *`. `FOR UPDATE SKIP LOCKED` makes concurrent workers safe with no external lock.
2. Group by org + channel; resolve provider; check org quota and rate limits.
3. `provider.send()` with a hard 10 s timeout.
4. `ok` → `sent`. Retryable failure → `failed`, `attempts + 1`, `next_attempt_at = now() + backoff` (exponential with jitter: ~1 m, 5 m, 25 m, 2 h, 10 h). Non-retryable (invalid number, opted out, template rejected) → terminal, and if a fallback channel is configured, enqueue a child row with `parent_message_id` and its own `dedupe_key`.
5. At `max_attempts` → terminal, surfaced on a **Failed messages** screen with manual retry, and counted in an alerting metric.

**Timeouts are "unknown", not "failed".** A timed-out send may still have been delivered, so it moves to `sent_unconfirmed` and reconciliation resolves it from the provider's API or webhook. Blind retry on timeout is a duplicate-message generator.

### 15.3 Delivery status

`notification_delivery_events` — `(message_id, provider_key, provider_message_id, status, occurred_at, raw jsonb, unique (provider_key, provider_event_id))`. Webhooks land in Route Handlers that verify signatures, dedupe, return 200 fast, and update the parent only when the new status is *later* in the lifecycle — out-of-order webhooks are normal, and a late `sent` must never overwrite a `delivered`.

### 15.4 Circuit breaker and observability

Per (org, provider): if the failure rate exceeds a threshold over a rolling window, open the circuit, route to the fallback, and alert. Track queue depth, **oldest queued age**, send/delivery/failure rates by channel and provider, cost per org, and top error codes. Alert on oldest-queued-age, not just depth — a stuck dispatcher and a busy one look identical by depth alone.

---

## 16. Dashboards

**Owner (org):** active members, new joins, expiring in 7/30 days, expired-not-renewed, revenue collected vs outstanding, **pending UPI confirmations**, revenue by branch, renewal rate, churn, **discounts given** (by staff member and reason), message spend.
**Owner (branch view) / Staff:** their branch only — expiring this week, collections today/this month, pending dues, pending UPI confirmations, new joins, quick actions.

Staff without `report.revenue` see operational counts but no money figures — the permission model already enforces it, and the dashboard simply omits the tiles.

**Every dashboard query runs under the querying user's RLS.** There is no "reporting mode" that bypasses policies — that is where cross-tenant leaks are born.

**By phase.** MVP: direct SQL against indexed tables with explicit date bounds (fast to ~10k members per org). Phase 5: nightly rollups into `analytics.daily_branch_metrics`; dashboards read rollups, drill-downs read live tables. Later: a read replica for heavy reporting; never point BI at the primary.

Long-running exports are **background jobs producing a file in Storage with a notification when ready** — a 50k-row CSV generated in a Server Action will hit the function timeout.

---

## 17. Background jobs and audit

### 17.1 Jobs

| Job | Cadence | Purpose |
|---|---|---|
| `dispatch-notifications` | 1 min | Send queued outbox messages (§15.2). |
| `retry-failed-notifications` | 5 min | Re-queue after backoff. |
| `schedule-expiry-reminders` | hourly | For branches whose *local* time matches their send time, enqueue reminders at each offset. Idempotent via `dedupe_key`. |
| `process-subscription-transitions` | hourly | `active → grace → expired`; recompute `members.status`. |
| `pending-upi-reminder` | hourly | Nudge the owner about UPI payments awaiting confirmation past the threshold. |
| `birthday-anniversary` | hourly | Greetings at branch-local send time. |
| `reconcile-message-status` | 15 min | Resolve `sent_unconfirmed` via provider APIs. |
| `refresh-analytics-rollups` | daily | Phase 5. |
| `cleanup` | daily | Expire invitations, purge old idempotency keys, prune raw webhook payloads. |
| `usage-counters` | daily | Message quota and entitlement counters (§21.2). |
| `reconcile-payments` | daily | Provider reconciliation (Phase 8). |

**Hourly, not daily, for anything member-facing** — "10 AM" is a different UTC instant in every branch. Each run selects only branches whose local wall-clock currently matches. This is the mechanism that makes the platform genuinely multi-region.

**Implementation:** `pg_cron` triggers Edge Functions via `pg_net`. Edge Functions authenticate with the service role and are the only place that key and the provider credentials are used. Every job is idempotent, records a `job_runs` row, takes an advisory lock so overlapping runs are impossible, and processes in bounded batches with a continuation token — a job trying to process 200k members in one 150-second invocation times out forever once you have real scale.

### 17.2 Audit log

```sql
create table audit.audit_logs (
  id bigint generated always as identity,
  occurred_at timestamptz not null default now(),
  organization_id uuid, gym_id uuid, branch_id uuid,
  actor_user_id uuid,
  actor_type text not null,        -- owner|staff|super_admin|system
  actor_label text,                -- denormalized; survives account deletion
  action text not null,            -- 'member.updated','payment.confirmed','staff.permission_changed'
  entity_type text not null, entity_id uuid,
  changed_fields text[],
  before jsonb, after jsonb,
  metadata jsonb,                  -- ip, user_agent, request_id, reason
  primary key (id, occurred_at)
) partition by range (occurred_at);
```

Written two ways: a generic `audit.log_row_change()` trigger on `members`, `member_subscriptions`, `invoices`, `payments`, `refunds`, `staff_memberships`, `staff_permission_overrides`, `roles`, `branches`, `gyms`, settings, and notification config — reading the actor from `current_setting('request.jwt.claims', true)`; plus explicit service-layer entries for actions with no single row change (login, export, bulk message, permission denial, **super-user org access**).

**Append-only, enforced:** no UPDATE or DELETE policy exists for any role, and a `BEFORE UPDATE OR DELETE` trigger raises unconditionally. `before`/`after` are redacted via a per-table allowlist so the audit log does not become a secondary PII store. **Never logged:** password hashes, tokens, provider credentials, document contents.

Retention: 24 months hot, then archive partitions to Storage.

**Priority audit events for this product:** price overrides and discounts, UPI confirm/reject, refunds, staff permission changes, member deletion, and super-user org access.

---

## 18. Next.js application architecture

### 18.1 Rendering rules

| Use | For | Never for |
|---|---|---|
| **Server Component** (default) | All data fetching, all authorization-sensitive rendering | Hooks or browser APIs |
| **Client Component** | Forms, tables, modals, charts | Fetching tenant data directly from the browser |
| **Server Action** | Every mutation from the app | Anything a third party calls |
| **Route Handler** | Webhooks, cron entry, file downloads, health checks | Things a Server Action does better |

`'use client'` goes as **low in the tree as possible** — a page is a Server Component that fetches and passes plain data to small client leaves.

### 18.2 The authorization chokepoint

**Every Server Action is a public HTTP endpoint.** It can be invoked directly with a crafted request; hiding the button is irrelevant. So every action goes through one factory:

```ts
export const updateMember = action
  .input(updateMemberSchema)                    // zod; same schema as the client form
  .authorize({ permission: 'member.update', scope: 'branch' })
  .handler(async ({ input, ctx }) => {
    // ctx: { user, organizationId, branchId, permissions, requestId, supabase }
    return memberService.update(ctx, input);
  });
```

In order: resolve session (401) → validate input (422 with field errors) → resolve tenant scope **from the session and URL, never the body** → check permission (403, audited) → run the handler with an RLS-bound client → map errors through the taxonomy (§24) → `revalidatePath` → return a typed `Result<T, AppError>` rather than throwing.

**Middleware does exactly two things:** refresh the Supabase session cookie and redirect unauthenticated requests. It is a UX optimisation, **not** the authorization boundary.

### 18.3 Supabase clients — three, with strict rules

1. **Browser client** — anon key + user JWT, RLS applies. Realtime and a few client reads only.
2. **Server client** — anon key + the user's session, RLS applies. **The default** for Server Components, Server Actions, and Route Handlers.
3. **Service client** — service-role key, **bypasses RLS entirely**. Permitted only in webhook handlers, Edge Functions/cron, the signup RPC path, and admin scripts. Lives in `src/core/db/service-client.ts`, which begins with `import 'server-only'`; an ESLint `no-restricted-imports` rule forbids importing it from `features/**` or any `'use client'` file. Every use carries a justifying comment.

**Rule of thumb: if a human's permissions should govern the operation, you must not be holding the service key.**

### 18.4 Routes

```
/                                     → marketing / redirect
/login  /forgot-password  /accept-invite/[token]
/signup                               → creates Org + Gym + Branch in one transaction
/select-organization                  → only when the user has >1 org

/o/[orgSlug]/                         → owner dashboard
/o/[orgSlug]/gyms       /branches     /staff        /plans      /reports
/o/[orgSlug]/notifications/{templates,automation,logs}
/o/[orgSlug]/settings/{general,localization,audit}

/o/[orgSlug]/b/[branchSlug]/          → branch dashboard
  .../members  .../members/new  .../members/[memberId]
  .../memberships   .../invoices   .../payments
  .../payments/pending              → UPI confirmation queue
  .../reports  .../settings

/admin/...                            → super user (separate layout + guard)
/m/...                                → member portal (route group RESERVED, Phase 6)

/api/webhooks/notifications/[provider]
/api/webhooks/payments/[provider]     → Phase 8; raw body, signature verified
/api/health
```

Tenant scope in the URL means deep links work and authorization is a pure function of the request. `[orgSlug]`/`[branchSlug]` resolve to IDs in the layout, which enforces access and provides scope via React `cache()` so it resolves once per request.

Every list route implements `loading.tsx` (skeletons), `error.tsx` (with reset), `not-found.tsx`, and a first-class **empty state** with the primary action.

### 18.5 Data-fetching conventions

Queries live in `features/*/queries/*.ts` as plain async functions `(ctx, params)` returning typed rows, callable from Server Components and Server Actions alike. **All list queries paginate server-side** (default 25, max 100), keyset for large tables. No `select *` in lists. Search uses the `tsvector`/trigram indexes, never unbounded `ilike '%…%'`.

---

## 19. Folder structure

```
FitDeskApp/
├─ src/
│  ├─ app/                          # ROUTES ONLY — thin, no business logic
│  │  ├─ (marketing)/  (auth)/  (onboarding)/
│  │  ├─ (app)/o/[orgSlug]/{...,b/[branchSlug]/...}/
│  │  ├─ (platform)/admin/
│  │  ├─ (member)/m/                # RESERVED — Phase 6
│  │  └─ api/{webhooks,health}/
│  │
│  ├─ features/                     # THE APPLICATION. One folder per bounded context.
│  │  ├─ members/{components,queries,actions,services,schemas,types,hooks}/
│  │  ├─ memberships/               #   plans + subscriptions + custom pricing + freezes
│  │  ├─ billing/                   #   invoices, payments, UPI confirmation, refunds
│  │  ├─ notifications/
│  │  ├─ organizations/             #   orgs, gyms, branches, settings
│  │  ├─ staff/                     #   memberships, permissions, invitations
│  │  ├─ analytics/
│  │  ├─ audit/
│  │  └─ attendance/                # RESERVED — MVP 2
│  │
│  ├─ core/
│  │  ├─ auth/  authz/  db/  errors/  logging/
│  │  ├─ money/  datetime/  phone/  i18n/
│  │  ├─ config/                    # zod env schema, SPLIT server/public (§21.1)
│  │  └─ result/
│  │
│  ├─ services/                     # OUTBOUND INTEGRATIONS
│  │  ├─ notifications/providers/   # TYPES + mock only. Real adapters live in
│  │  │                             #   supabase/functions — see §21.1
│  │  ├─ payments/providers/{manual,razorpay,stripe}/
│  │  └─ storage/
│  │
│  ├─ components/{ui,layout,data}/
│  └─ lib/
│
├─ supabase/
│  ├─ migrations/                   # timestamped SQL, forward-only, in git
│  ├─ functions/                    # Edge Functions — THE ONLY holders of provider secrets
│  │  ├─ dispatch-notifications/
│  │  ├─ _shared/providers/{gupshup,meta-whatsapp,msg91,twilio,resend}/
│  │  └─ cron-*/
│  ├─ seed/
│  └─ tests/                        # pgTAP — RLS and constraint tests
│
├─ e2e/  scripts/  docs/
└─ plan.md
```

**The rule that keeps this honest:** `app/` imports from `features/`; `features/` import from `core/` and `services/`; `core/` and `services/` import from neither. Cross-feature imports go through a feature's `index.ts`. Enforce with `eslint-plugin-boundaries` — the discipline does not survive month three without a linter.

---

## 20. Service boundaries

**A modular monolith, deliberately.** Microservices would buy nothing here and cost a great deal: every module shares one Postgres and one tenancy model; transactional integrity across subscription + invoice + payment + outbox is a hard requirement (replacing an atomic commit with sagas is a large downgrade); the team is small; and the workload — many gyms, low per-gym concurrency — scales vertically for years. RLS is a *database* boundary; splitting services does not improve isolation, it multiplies the places that must get it right.

Modules: **Identity**, **Tenancy**, **Access**, **Member**, **Membership**, **Billing**, **Notification**, **Reporting**, **Audit** (**Attendance** later).

Rules: a module owns its tables and is their only writer; cross-module reads go through the owning module's query functions, not raw joins; cross-module *effects* go through domain events (Billing emits `payment.confirmed`; Notification subscribes). The bus in the MVP is a direct call plus outbox rows — the *shape* is decoupled even though the transport is in-process. If Notification ever needs to be a separate deployable, that extraction is a week, not a rewrite.

---

## 21. Security

### 21.1 Credential containment — the premium-service boundary

Messaging is a **paid service you resell**. A leaked WhatsApp or SMS credential is someone spending your money. This gets a stricter rule than "keep secrets in env vars".

**The Next.js application holds no messaging-provider credential at all.**

The app writes outbox rows to Postgres. That is the entirety of its involvement in sending. Provider adapters, API keys, sender IDs, and DLT identifiers live **only** in `supabase/functions/` and are injected as **Edge Function secrets** — not in Vercel env, because the Next.js server never needs them. A full compromise of the web tier yields no ability to send a single message on your account.

Enforcement, all mechanical:

1. **Exactly two `NEXT_PUBLIC_*` variables exist, ever:** `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. A CI check fails the build if any other `NEXT_PUBLIC_` name appears in the repo or the environment.
2. **The env schema is split.** `core/config/public.ts` exports the two public values. `core/config/server.ts` starts with `import 'server-only'` and holds the rest. Importing `server.ts` from a `'use client'` module is a build error, not a runtime surprise.
3. **Provider adapters do not exist in the Next.js bundle.** `src/services/notifications/providers/` contains *types* and a mock only. Real adapters live under `supabase/functions/_shared/providers/`. There is no import path from the app to a real adapter.
4. **Per-org credentials live in Supabase Vault**, decrypted only inside Edge Functions. The `org_notification_providers.credentials_ref` column stores a Vault reference, never a secret, and **the credential column is excluded from every SELECT policy and from every generated type** — the settings UI writes credentials through a `SECURITY DEFINER` RPC and reads back only a masked last-4 and a "configured / not configured" flag.
5. **CI greps the built client bundle** (`.next/static/**`) for the service-role key, every provider key, and a fingerprint of each secret value, failing the build on a hit. This is the check that catches the mistake nobody predicted.
6. **Provider errors are never echoed to the client.** A failed send returns a generic message plus a request ID; the provider's response body goes to the logs. Provider error text routinely contains account identifiers and occasionally partial keys.
7. **No secret is ever logged**, and the Sentry `beforeSend` hook scrubs anything matching the known key patterns.
8. Rotation is a documented runbook: rotate in the provider, update the Edge Function secret, redeploy the function. The Next.js app is not redeployed, because it never had the key.

The same rule applies to payment credentials in Phase 8: gateway secrets belong to Edge Functions and webhook Route Handlers, never to a component tree.

### 21.2 Message quota and abuse control

Because you pay per message, a runaway loop or an over-enthusiastic campaign is a direct financial loss.

- `org_message_quotas` — `(organization_id, period_start, period_end, channel, included_count, used_count, hard_cap)`. Incremented on send, evaluated **at enqueue time** so a message over cap is created as `suppressed` with a clear reason rather than silently dropped or expensively sent.
- Per-org, per-minute send rate limit in the dispatcher, independent of the quota.
- Bulk/broadcast sends require `notification.broadcast` (off by default for Staff), show a recipient count and an estimated cost, and require explicit confirmation above a threshold.
- A daily digest of message spend per org; alert on an anomalous spike.

### 21.3 Everything else

**Tenant isolation** — §4, §8: composite FKs, forced RLS, `organization_id` never accepted as input.

**Input validation** — zod at every boundary: action inputs, route bodies, webhook payloads (after signature verification), env at boot, URL params. The *same* schema drives client validation so the two cannot drift; the server copy is authoritative.

**Injection** — no string-concatenated SQL. `SECURITY DEFINER` functions pin `search_path` (an unpinned one is a privilege-escalation hole, not a style issue) and use `format(%I/%L)` if they ever build dynamic SQL.

**XSS** — React escapes by default; `dangerouslySetInnerHTML` banned by lint. Rendered templates escaped per channel. Strict CSP with nonces, plus `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, HSTS.

**CSRF** — Server Actions have framework-level origin protection; cookies `SameSite=Lax`, `Secure`, `HttpOnly`. Mutating Route Handlers verify `Origin`. Webhooks use signatures instead.

**Rate limiting** — per-IP on auth endpoints with exponential lockout; per-user on mutations; per-org on sending and bulk operations; per-provider on webhook ingestion.

**File uploads** — §23. Private buckets, server-issued signed URLs, MIME sniffed from magic bytes rather than trusting the extension, size caps, randomized paths, never a user-supplied filename on disk.

**Sensitive data** — PII minimized; audit redaction; no PII in logs, URLs, or query strings (log IDs, not names); Sentry scrubbing.

**Session security** — 1 h access tokens, rotating refresh tokens with reuse detection, global sign-out on role revocation and password change, MFA for Super Users and Owners once shipped.

**Dependencies** — Dependabot, `npm audit` in CI, lockfile committed, gitleaks, and a rule against adding a dependency for something under ~50 lines.

---

## 22. Internationalization

**Nothing about India is hardcoded.** India is *seed data*; the code paths are identical everywhere.

| Concern | Mechanism |
|---|---|
| Country | `branches.country_code` → `countries`. Drives dial code, default currency/locale. |
| Currency | `branches.currency` → `currencies.exponent`. Minor units + code. Multi-currency orgs report in a base currency with a snapshotted `fx_rate`. |
| Timezone | `branches.timezone`, IANA, `not null`. All storage UTC; all business dates derived from it. |
| Date/number | `Intl.DateTimeFormat` / `Intl.NumberFormat`. Never hand-rolled, never `DD/MM` string maths. |
| Phone | E.164 in storage. `libphonenumber-js` normalizes on entry with the branch country as default region. |
| Language | `next-intl`, locale in the URL. English at launch; Hindi in Phase 5. Message keys from day one — retrofitting i18n into JSX is a multi-week refactor. |
| RTL | Logical CSS properties (`ms-`/`me-`/`ps-`/`pe-`) and `dir` on `<html>` from day one. |
| Fiscal year | Org setting (India 1 Apr, US 1 Jan) — drives numbering periods and reports. |
| Week start | Locale-derived, overridable (Sunday vs Monday changes every weekly report). |
| Names | One required `first_name`, optional `last_name`. No assumptions about order or honorifics. |
| Address | `jsonb` plus a country-driven form layout. A fixed `state`/`zip` schema breaks in most of the world. |

**Daylight saving** is the trap. Handled by: business dates as `date`; membership terms in whole days; hourly jobs comparing branch-local wall-clock rather than precomputed UTC instants; date arithmetic via Luxon in the branch zone, never by adding 86,400 seconds.

---

## 23. Files and documents

All buckets **private**; no public bucket exists in this system.

| Bucket | Contents | Path | Limit |
|---|---|---|---|
| `member-photos` | Profile photos | `{org_id}/{branch_id}/{member_id}/{uuid}.webp` | 5 MB, images |
| `member-documents` | ID proofs, signed agreements | `{org_id}/{member_id}/{uuid}.{ext}` | 10 MB, pdf/jpg/png |
| `payment-proofs` | UPI screenshots / slips | `{org_id}/{branch_id}/{payment_id}/{uuid}.{ext}` | 5 MB, images/pdf |
| `gym-assets` | Logos, UPI QR images | `{org_id}/{gym_id}/{uuid}.{ext}` | 5 MB, images |
| `exports` | Generated reports | `{org_id}/{user_id}/{uuid}.csv` | Purged after 7 days |

**The org ID is the first path segment**, so a storage policy is a prefix check against `current_user_org_ids()` — the same isolation model as the database. Metadata lives in tables; bytes live in the bucket.

Access is exclusively via **short-lived signed URLs** (5–15 min) issued by a Server Action that checks the permission first. Uploads use signed *upload* URLs so bytes never pass through the Next.js server. Validate real MIME by sniffing magic bytes. Strip EXIF (including GPS) from photos.

---

## 24. Errors and observability

```ts
type AppErrorCode =
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_FAILED'
  | 'CONFLICT'            // optimistic-lock / duplicate
  | 'BUSINESS_RULE'       // overlapping membership, discount above ceiling, ...
  | 'RATE_LIMITED' | 'QUOTA_EXCEEDED' | 'PROVIDER_UNAVAILABLE' | 'INTERNAL';
```

Business rules produce `BUSINESS_RULE` with a **specific, actionable** message ("This member already has an active membership until 31 Mar 2027") — most "errors" in this domain are the front desk being told something useful. `INTERNAL` produces a generic message plus a **request ID** the user can quote; details go to Sentry, never to the browser. Postgres codes map centrally (`23505` → CONFLICT with the violated constraint translated into a human sentence, `23503` → BUSINESS_RULE, empty-result-under-RLS → NOT_FOUND). **RLS denials surface as 404, not 403**, so the response does not confirm another tenant's record exists.

Server Actions return `Result<T, AppError>`; they do not throw across the boundary.

Observability: structured JSON logs with `request_id`, `user_id`, `organization_id`, `branch_id`, route, duration — **never** names, phone numbers, or amounts. Sentry with PII scrubbing and release tracking. `/api/health` checking DB, storage, and queue depth. Alerts on error rate, oldest queued notification age, failed-notification rate by provider, failed job runs, p95 latency, auth failure spikes, and **message-spend anomalies**.

Runbooks in `docs/runbooks/` for what will actually happen: notification provider outage, stuck dispatcher, message-quota breach, credential rotation, and suspected cross-tenant exposure.

---

## 25. Performance

**Do now** (cheap, expensive to retrofit): every FK indexed; every tenant index leading with `organization_id`; partial indexes matching the RLS predicates and `deleted_at is null`; server-side pagination with a hard max; `(select auth.uid())` in every policy; `STABLE` predicates; GIN/trigram member search; no `select *` in lists; `React.cache()` for scope resolution; `EXPLAIN ANALYZE` on the ten hottest queries before launch.

**Do later, when measured:** analytics rollups (Phase 5); pgmq for notification volume (Phase 5); attendance partitioning (MVP 2); Redis caching of permission resolution (only if profiling shows it); read replica for reporting; Supavisor transaction-mode pooling (turn on before the first big customer, not after).

**Do not do now:** sharding, CQRS, event sourcing, a search cluster, GraphQL, microservices.

**Capacity:** 1k gyms / 1M members is comfortably one well-indexed Postgres instance *if* every query is tenant-scoped and paginated. The first things to break are reporting scans (fixed by rollups) and notification throughput (fixed by the queue). Neither requires a schema change.

---

## 26. Testing

| Layer | Tool | Scope |
|---|---|---|
| Unit | Vitest | Money and rounding, **price-override and discount maths**, date/timezone/DST helpers, permission resolution **including per-staff overrides**, template rendering, phone normalization, subscription date maths, backoff. |
| **RLS / DB** | **pgTAP** | **The most important suite in the project.** |
| Integration | Vitest + local Supabase | Sell → invoice → **UPI pending → confirm** → outbox; renewal chains carrying the negotiated price; freeze maths; webhook idempotency. |
| E2E | Playwright | Signup → onboarding → add member → sell at a custom price → record UPI → confirm as owner → verify queued notification. Staff permission toggling. Invitation acceptance. |
| Contract | Vitest + fixtures | Each provider adapter against captured payloads, including error and malformed responses. |

**The tenant-isolation suite is mandatory and blocks merges.** Seed two full organizations with overlapping-looking data, then for **every** tenant-scoped table assert, as each role:

```sql
set local role authenticated;
set local request.jwt.claims = '{"sub":"<org-a-staff-uuid>","role":"authenticated"}';
select is_empty($$ select 1 from members where organization_id = '<org-b>' $$,
               'org A staff sees no org B members');
select throws_ok($$ insert into members (organization_id, primary_branch_id, ...)
                    values ('<org-b>', '<org-b-branch>', ...) $$,
                 'org A staff cannot insert into org B');
```

Assert additionally: branch-scoped staff read no other branch; staff without `report.revenue` read no payment amounts; staff without `payment.confirm` cannot move a payment to `succeeded`; staff cannot grant themselves a permission they lack; **staff cannot create an Owner, an Owner can**; no role can UPDATE or DELETE `audit.audit_logs`; the credentials column of `org_notification_providers` is unreadable by anyone. A **generated** test asserts every table in `public` has RLS enabled and at least one policy, so a new table cannot ship unprotected.

Also test: running the reminder cron twice creates one message; two concurrent renewals produce one subscription and one conflict; a discount above the ceiling is rejected for staff and allowed for the owner.

---

## 27. Environments and deployment

| Env | App | Supabase | Data |
|---|---|---|---|
| Local | `next dev` | `supabase start` (Docker) | Seeded fixtures |
| Preview (per PR) | Vercel preview | Supabase preview branch | Seeded fixtures |
| Staging | Vercel | Dedicated project | Anonymized production-shaped data |
| Production | Vercel | Dedicated project, PITR on | Real |

**Migrations** are forward-only timestamped SQL in `supabase/migrations/`, generated with `supabase db diff`, reviewed as code, applied by CI — never by hand in the dashboard. Anything destructive is additive-then-cleanup (add column → backfill → switch reads → drop later), so a rollback never needs to restore data.

**Seeds:** reference data (countries, currencies, timezones, permissions, the three system roles and their `role_permissions`, notification events, default templates) is a *migration*, not a dev fixture — production needs it. Demo data is separate and never runs in production.

**CI on every PR:** typecheck → lint (boundaries, no-service-client, **no stray `NEXT_PUBLIC_`**) → unit tests → `supabase start` + migrations + **pgTAP RLS suite** → build → **client-bundle secret scan** → Playwright smoke → gitleaks. Merge to `main` deploys staging; a tagged release promotes to production. **Edge Functions deploy separately** with their own secrets.

**Backups:** Supabase daily backups plus PITR on production, with a **quarterly restore drill** — an untested backup is a hope. Storage buckets included. RPO ≤ 5 min, RTO ≤ 4 h.

**Env vars** are parsed by a zod schema at boot; a missing var fails the build rather than surfacing as `undefined` at 2 AM.

---

## 28. Data lifecycle

| Event | Behaviour |
|---|---|
| **Member deactivated** | `status='inactive'`. Data retained, excluded from active counts and marketing. Reversible. |
| **Member deleted (soft)** | `deleted_at` set, PII retained, hidden from lists, excluded from sends. Invoices and payments retained and reportable. Reversible by an owner within the retention window. |
| **Member erasure request (DPDP)** | Anonymize, do not delete: name → "Deleted Member #1234", phone/email/DOB/photo/documents nulled and objects removed, `anonymized_at` set. **Financial rows retained** but stripped of PII. Logged with the request reference. |
| **Membership cancelled** | Status + reason + timestamp. Never deleted. |
| **Staff removed** | §6.5 — membership ended, sessions revoked, historical `created_by` preserved. |
| **Branch closed** | `status='closed'`. Read-only: no new members or sales. History queryable. Members must be transferred first (blocked otherwise, with a bulk-transfer tool). |
| **Gym deleted** | Soft delete, requires all branches closed first. |
| **Organization cancelled** | 30-day read-only grace, then export offered, then scheduled anonymization. **Never a `DELETE FROM organizations` cascade** — one wrong `WHERE` destroys a customer's business. Hard deletion is a two-person, audited procedure with a mandatory pre-export. |
| **Notification logs** | Bodies purged after 90 days; metadata (status, cost, timestamps) retained 24 months for billing and disputes. |
| **Audit logs** | 24 months hot, then archived. Never deleted while an org is active. |

**Data export** (Phase 3): an owner can trigger a full tenant export — every table filtered by `organization_id` — delivered as a zip via a signed URL. The denormalized tenant key makes this a loop rather than a graph traversal.

---

## 29. Edge cases

| # | Case | Handling |
|---|---|---|
| 1 | Owner runs several gyms | One org, several `gyms`, one owner membership at org scope. Org dashboard aggregates; a gym switcher scopes down. |
| 2 | Owner runs gyms in different countries | Country/currency/timezone are **branch** attributes. Reports offer native currency per branch plus a base-currency roll-up with snapshotted FX. |
| 3 | Owner adds a second owner | `can_grant_role` compares rank `<=`, so owner (50) may grant owner (50). Staff (10) cannot. |
| 4 | Owner is away; staff needs refund rights temporarily | Owner ticks `payment.refund` on that staff member. A `staff_permission_overrides` row plus an audit entry. Unticking revokes it on the next query — no token wait, because permissions are read live. |
| 5 | Member negotiates a lower price | `agreed_price_minor` set below `list_price_minor`, reason required, audited. Discount is derived and appears in the Discounts report. |
| 6 | Member's rate must persist across renewals | Renewal pre-fills from the **previous subscription**, not the plan. |
| 7 | Staff tries to discount beyond the ceiling | Blocked unless they hold `subscription.override_price`; the owner can approve. Enforced in the RPC, not just the UI. |
| 8 | Fully bespoke membership with no matching plan | `plan_id = NULL`, `is_custom = true`, terms in `plan_snapshot`. Keeps one-off deals out of the catalogue. |
| 9 | Member transfers branch | Transfer row + `primary_branch_id` update. **History stays with the original branch** so past revenue never changes retroactively. |
| 10 | Staff transfers branch | End the old membership row, create a new one. Records they created still point at them; old-branch access stops immediately. |
| 11 | Staff removed but has historical records | `on delete restrict` on `created_by`; the auth user is disabled, never deleted; the audit log holds a denormalized `actor_label`. |
| 12 | Same person is staff at gym A, member at gym B | One `auth.users`, one `staff_memberships` in A, one `members` row in B. Independent by construction. |
| 13 | Org suspended for non-payment | `status='suspended'`. Reads permitted; a `WITH CHECK` blocks writes. Customers keep their data and can pay to restore. |
| 14 | UPI paid but owner has not confirmed | Payment sits `pending_confirmation`; the invoice still shows due; the membership activates or not per branch setting; the owner is reminded after the threshold. |
| 15 | UPI confirmed twice (double click) | The confirm RPC guards on `where status = 'pending_confirmation'`; the second call affects zero rows and returns the already-confirmed state. |
| 16 | UPI payment rejected after the membership activated | Payment → `cancelled` with reason; invoice returns to due; the membership is **not** silently revoked — it surfaces on a "paid?" exceptions list for the owner to decide, because auto-revoking a member over a mis-typed UTR is worse than the dues. |
| 17 | Membership expires while payment pending | Independent state machines. The subscription follows its dates; the invoice stays due. The member appears in both lists. Grace period is the operational bridge. |
| 18 | Payment webhook arrives twice (Phase 8) | `unique (provider, provider_event_id)`; the second insert affects zero rows and returns 200 without processing. |
| 19 | Notification provider down | Outbox rows stay `queued`; backoff retries; the circuit breaker routes to the fallback. Nothing is lost and no user request fails. |
| 20 | Reminder cron runs twice | `dedupe_key` unique index. The second run inserts nothing. |
| 21 | WhatsApp delivery fails | Terminal failure triggers the SMS fallback as a child message with its own `dedupe_key`, linked by `parent_message_id`. Both attempts visible in the log. |
| 22 | WhatsApp template not yet approved | The dispatcher refuses to send it, falls back to SMS, and flags it on the templates screen. |
| 23 | SMS template not DLT-registered | Same refuse-and-flag behaviour. Prevents silent production failure across every Indian customer. |
| 24 | Member opted out of SMS | Checked at enqueue; the message is created `suppressed` with a reason, so the trail shows what was *not* sent and why. |
| 25 | Message quota exhausted | Enqueued as `suppressed` with `QUOTA_EXCEEDED`, surfaced to the owner with an upgrade prompt. Never silently dropped, never sent over cap. |
| 26 | Runaway loop enqueues thousands of messages | Per-org rate limit in the dispatcher plus the hard cap; broadcast above a threshold requires explicit confirmation with an estimated cost. |
| 27 | Member changes phone number | Updated and audited; the org-scoped partial unique index rejects a collision; queued messages use `recipient_address` **resolved at enqueue time**, so an in-flight message still goes to the old number — acceptable and honest. |
| 28 | Two staff renew the same member simultaneously | Optimistic locking on `version` plus the `EXCLUDE` overlap constraint. One succeeds; the other gets a clear conflict. Never two invoices. |
| 29 | Duplicate member created | Hard block on duplicate phone within the org; soft warning on name + DOB; `member_merges` (Phase 3) preserves references. |
| 30 | DST transition during a membership term | Terms are whole `date`s; no timestamp arithmetic; jobs compare branch-local wall clock hourly. DST cannot shift an expiry. |
| 31 | Gym changes plan price | The old version is archived, a new one created. Existing subscriptions keep their snapshot and their agreed price. Historical invoices unchanged. |
| 32 | Gym changes currency | Prohibited on a branch with transactions. The supported path is a new branch or a supervised migration. Flagged in the UI, never silently allowed. |
| 33 | Tax is introduced later | `tax_minor` columns already exist at 0; new invoices compute tax, historical ones are untouched. No migration of financial rows. |
| 34 | Attendance is introduced in MVP 2 | `branches.timezone` is already `not null` and settings inheritance already exists, so the `business_date` trigger and check-in rules drop in without touching existing tables. |
| 35 | Super user needs to debug a customer issue | Full access by design, with an `super_admin.org_accessed` audit entry per org context entered. |
| 36 | Invoice needs voiding after issue | Never deleted or edited — voided with a reason, or corrected by a credit note. Numbering stays sequential. |
| 37 | An org grows to 400 branches | `current_user_branch_ids()` returns a large array. If profiling shows it hurts, switch to a denormalized `staff_branch_access` table maintained by trigger — a drop-in replacement behind the same function name, no business-table change. |

---

## 30. UX structure by role

| Role | Lands on | Navigation |
|---|---|---|
| **Super User** | `/admin` | Organizations · Provider health · Message volume and spend · System audit · Feature flags |
| **Gym Owner** | `/o/[org]` | Dashboard · Members · Memberships · Plans · Invoices · Payments (incl. **Pending UPI**) · Reports · Branches · Staff · Notifications · Settings |
| **Staff** | `/o/[org]/b/[branch]` | Members · Sell / Renew · Invoices · Record payment · Today's expiries · Dues. Money and settings tiles appear only with the matching permission. |
| **Member** (Phase 6) | `/m` | My membership · Invoices · Profile · Communication preferences |

The **branch switcher** sits in the global header and lists only reachable branches; switching navigates to the equivalent route rather than mutating hidden state.

The most-used screen in this MVP is **member search → sell or renew → collect payment**. It deserves disproportionate care: one always-focused search field (name / phone / member code), sub-300 ms results, membership status and expiry visible without a click, the negotiated price pre-filled and editable, and the UPI QR one tap away. Design it for someone with a queue forming behind the member.

---

## 31. Roadmap

**Phase 0 — Foundations (week 1).** Repo, TypeScript strict, Tailwind + shadcn, ESLint with boundary and secret rules, Supabase local, CI, **split env schema**, error/Result/logging/Money/datetime/phone primitives, `docs/adr`.

**Phase 1 — Tenancy, auth, roles (weeks 2–4).** Reference data; `organizations`/`gyms`/`branches` with composite FKs and immutability triggers; permissions, the three system roles, `staff_memberships`, `staff_permission_overrides`; RLS predicates and policies; **pgTAP isolation suite**; audit infrastructure; signup + onboarding wizard; invitations; org/branch switching; app shell; `authorize()` and the action factory. **Also: start Meta business verification and DLT registration — the lead time is weeks and it gates Phase 5.** *Exit criteria: the isolation suite is green and blocking merges; a revoked staff member loses access on their next query.*

**Phase 2 — Members and memberships (weeks 5–8).** Member CRUD, search, photos, notes, tags, documents, branch access and transfer; plan catalogue with versioning; **custom pricing with the override ceiling and reason**; sell/renew/freeze/cancel RPCs; the `EXCLUDE` overlap constraint; status-transition job; branch settings and hours.

**Phase 3 — Billing, offline (weeks 9–11).** Invoices with sequential numbering, line items, payments, **UPI pending-confirmation flow and the confirmation queue**, refunds, dues tracking, printable invoice and receipt, collection and **discounts-given** reports. Provider interface and webhook tables built, unused.

**Phase 4 — Operations hardening (weeks 12–13).** CSV import, member merge, bulk operations, background exports, empty/loading/error states everywhere, first Playwright suite, `EXPLAIN` pass.

**Phase 5 — Notifications (weeks 14–17).** Outbox, dispatcher Edge Function, retry/backoff/circuit breaker, provider adapters, templates with approval and DLT state, event configuration with inheritance, preferences and opt-out, delivery webhooks, notification log UI, quotas and spend reporting, scheduled reminder jobs. **Prove the pipeline end to end with the mock provider before touching a real vendor.**

**Phase 6 — Analytics, audit UI, member portal.** Role dashboards, rollups, revenue/renewal/churn reports, audit viewer; then phone-OTP member auth and the member portal.

**MVP 2 — Attendance.** Check-in/check-out, `business_date` trigger, duplicate rules, kiosk and rotating-QR check-in, attendance reports, table partitioning.

**Phase 8 — Online payments.** Razorpay then Stripe, checkout, webhooks, auto-debit, dunning, reconciliation. **Tax/GST engine lands here or earlier if a customer needs compliant invoices.**

**Phase 9 — Platform billing.** SaaS plans, entitlements, usage metering, trials, upgrade/downgrade.

**Future (must remain possible, do not build):** classes and bookings, trainer workout/diet plans, leads/CRM, marketing campaigns, loyalty and referrals, mobile apps, biometric access control, equipment and inventory, franchise royalty accounting, AI insights, a public API, white-label custom domains.

---

## 32. Architecture decisions

| # | Decision | Reasoning | Cost if wrong |
|---|---|---|---|
| AD-1 | Organization is the sole tenant boundary; `organization_id` denormalized everywhere | Single-hop RLS, no recursive policies, tenant-leading indexes, one-predicate export | Very high — every table and policy |
| AD-2 | Composite FKs `(parent_id, organization_id)` | Makes cross-tenant rows *impossible*, not merely *disallowed* | High — full FK rework |
| AD-3 | Three levels (Org → Gym → Branch) | Minimum supporting multi-brand without migration; hidden in the UI for simple gyms | Very high |
| AD-4 | **Three roles, but permission keys underneath** | Satisfies "not many roles" while making "staff can also do X" a checkbox and future roles a data change | Moderate, and painful under customer pressure |
| AD-5 | Per-staff permission overrides | Directly models "covering for the owner while away" without inventing roles | Low |
| AD-6 | Super User has full access, with audited org-entry | The platform operator's own account; the audit trail is the safeguard that costs nothing | Low now; the `support_access_grants` upgrade is additive |
| AD-7 | RLS via `STABLE SECURITY DEFINER` functions, not JWT claims | Revocation is immediate; no stale-permission window | Low (ADR required) |
| AD-8 | Money as integer minor units; exponent from a table | Floats corrupt money; assuming 2 decimals breaks JPY/KWD | Very high — migrating financial rows |
| AD-9 | **`agreed_price_minor` separate from `list_price_minor`** | Members genuinely pay different amounts; discount must be derived and reportable, not lost | High — discount history unreconstructible once lost |
| AD-10 | `plan_snapshot` on subscriptions; `plan_id` nullable for custom | History must not change when the catalogue does; one-off deals must not pollute the catalogue | High |
| AD-11 | **`tax_minor` columns exist at zero despite no tax engine** | Adding GST later becomes a computation change, never an `ALTER TABLE` on real money | Free now, high later |
| AD-12 | **UPI as an explicit `pending_confirmation` state** | The money lands in the owner's bank, not the platform; the system must track a claim, never assert a transfer | Moderate |
| AD-13 | Business dates as `date` in branch timezone | Immune to DST; correct local-day semantics | Moderate, plus a long tail of subtly wrong reports |
| AD-14 | Transactional outbox + `dedupe_key` unique index | No lost or duplicated messages; outages never fail user requests | Moderate; catastrophic to omit the dedupe |
| AD-15 | **Provider credentials only in Edge Functions, never in the Next.js app** | Messaging is a paid service; a web-tier compromise must not be able to spend the owner's money | Low to adopt now, high to retrofit |
| AD-16 | Message quotas evaluated at enqueue | A runaway loop is a direct financial loss; suppressing beats sending or silently dropping | Low |
| AD-17 | Attendance deferred but `branches.timezone` `not null` now | Keeps MVP 2 a drop-in rather than a schema change | Free |
| AD-18 | Modular monolith | Shared DB, transactional integrity, small team, vertical-scaling workload | Extraction is a week per module, by design |
| AD-19 | Server Actions with one `authorize()` chokepoint | Less machinery, typed end to end; prevents the "public endpoint" mistake | Low |
| AD-20 | Creation of subscriptions/invoices via `SECURITY DEFINER` RPCs only | Multi-step invariants must be atomic | Moderate |
| AD-21 | Soft delete + anonymization; never hard-delete financial or audit data | Statutory retention and dispute resolution beat tidiness | Irreversible |
| AD-22 | Storage paths prefixed `{org_id}`; private buckets + signed URLs only | Storage isolation mirrors DB isolation | High — re-keying every object |

### Assumptions

1. Supabase Cloud and Vercel are acceptable for production; no self-hosting or data-residency rule currently forbids them.
2. The platform is **not** a payment facilitator — it records payments and later initiates them through a licensed gateway. It never holds funds, so PCI scope stays SAQ-A.
3. UPI settles into the gym's own bank account; the platform has no visibility into it and therefore requires human confirmation.
4. Members are adults or have guardian consent captured offline.
5. English-only UI at launch is acceptable; Hindi in Phase 5.
6. A gym's staff count is small (< 100) and a user's branch count small (< 50), which is what makes the array-based RLS predicates fast.
7. Invoices in the MVP are receipts, not GST tax invoices. Customers needing compliant tax invoices are served after the tax engine lands.
8. WhatsApp is used for *business-initiated templated* messaging; no conversational inbox in the MVP.
9. The Super User is the platform operator (a very small, trusted set), not a support team.

### Open questions

| # | Question | Blocks | Default if unanswered |
|---|---|---|---|
| Q1 | Who pays for the platform, and what are the tiers and message quotas? | Phase 9; quota enforcement in Phase 5 | Build the check sites; default limits to unlimited but quota-metered |
| Q2 | Which WhatsApp BSP, and has Meta business verification started? | Phase 5, **long lead time** | Build against Meta Cloud API; Gupshup as a second adapter |
| Q3 | Is DLT registration owned by the platform or by each gym? | Phase 5, **legal requirement in India** | Platform registers its own header; per-org headers supported as a setting |
| Q4 | When is a GST-compliant tax invoice first needed? | Tax engine phasing | Defer until a customer requires it |
| Q5 | Does any target customer require in-country data residency? | Region selection, before launch | Single region (`ap-south-1`) |
| Q6 | Retention for member PII after an org cancels? | Phase 4 lifecycle jobs | 90 days read-only, then anonymize |
| Q7 | Must the MVP import from a specific incumbent product? | Phase 4 importer | Generic CSV with a column mapper |
| Q8 | Do any customers need per-gym custom domains / white-label? | Routing model | Path-based `/o/[slug]`; subdomains are additive later |
| Q9 | Is a physical access-control integration planned within a year? | Attendance device model in MVP 2 | Reserved, no vendor integration |

### Rework risks and how this design avoids them

| Risk | Avoidance |
|---|---|
| Tenancy retrofit — the classic project-killer | Three-level hierarchy, denormalized tenant key, composite FKs from migration #1 |
| Role enum → real permissions | Permission keys and per-staff overrides from day one; more roles are an `INSERT` |
| Money as float, or discounts lost | Minor units + currency; `list` vs `agreed` price with a derived discount and a required reason |
| Tax added later forcing a financial-data migration | `tax_minor` columns exist at zero from the first invoice |
| History mutating when the catalogue changes | `plan_snapshot`, denormalized price on subscriptions and invoices, immutable issued invoices |
| Timezone bugs found by customers | `branches.timezone` `not null` **even before attendance exists**, `date`-typed terms, hourly branch-local jobs |
| Duplicate or lost notifications at scale | Transactional outbox + `dedupe_key` + status machine + reconciliation |
| A leaked provider credential spending your money | Credentials live only in Edge Functions; CI scans the client bundle; two `NEXT_PUBLIC_` vars, enforced |
| Payment double-processing (Phase 8) | `unique (provider, provider_event_id)`, idempotent processing, daily reconciliation — built before any gateway exists |
| RLS added late and incompletely | RLS in the same migration as the table; a generated test fails any table lacking a policy |
| Reporting degrading the transactional DB | Rollups designed now, built in Phase 6; exports are background jobs |
| i18n/RTL retrofit | Message keys, `Intl`, logical CSS properties from the first component |
| Attendance later forcing schema change | Branch timezone, settings inheritance, and partition-ready design already specified |

### Residual risks (accepted, with triggers)

1. **Array-based RLS predicates** degrade for a user with thousands of branches. *Trigger:* p95 on `members` > 200 ms. *Fix:* the denormalized `staff_branch_access` table behind the same function name (edge case 37).
2. **Live permission lookups** cost a function call per query. *Trigger:* profiling shows it dominates. *Fix:* cache org membership in a JWT claim, keep permissions live (AD-7).
3. **`scope_id` is polymorphic** and cannot carry an FK. *Mitigated* by a validation trigger and a nightly integrity check. The only place the AD-2 guarantee does not reach, deliberately small.
4. **Super User full access** is a single-account blast radius. *Mitigated* by MFA, a small visible account list, and org-entry auditing. *Upgrade path:* time-boxed support grants.

---

## 33. Implementation order

Build strictly in this order. Each step is verifiable before the next.

1. Repo, TypeScript strict, Tailwind + shadcn, ESLint (boundaries, no-service-client, no stray `NEXT_PUBLIC_`), Prettier, `supabase init`, CI skeleton.
2. `core/` primitives: **split env schema (public vs server-only)**, `Result`, `AppError`, logger, `Money`, datetime/branch-tz helpers, phone normalization.
3. Migration 001: extensions, enums, reference tables, seeds.
4. Migration 002: `organizations`, `gyms`, `branches` with composite FKs, immutability and `updated_at` triggers.
5. Migration 003: `permissions`, `roles` (three system roles), `role_permissions`, `staff_memberships`, `staff_permission_overrides`, `staff_invitations`, `platform_admins`, `user_profiles`; seed permissions with their `staff_default` flags.
6. Migration 004: `app` schema, RLS predicates, grants/revokes; enable + **force** RLS and write policies for everything so far.
7. Migration 005: audit schema, partitions, generic trigger, append-only guards; attach to existing tables.
8. **pgTAP isolation suite + the generated "every table has RLS" test. Wire into CI as a merge blocker.** Do not proceed until green.
9. Supabase clients, the lint rule guarding the service client, generated DB types.
10. `authorize()`, the action factory, `<Can>`, `usePermissions()`.
11. Auth: signup, login, verification, reset; onboarding wizard (Org + Gym + Branch in one RPC); org/branch resolution in layouts; app shell with switchers.
12. Staff: invitations, staff list, **the permission checklist UI**, `can_grant_role` guard (owner may create owner), revocation with session termination.
13. Branches and gyms: CRUD, settings with the inheritance resolver, business hours, holidays, UPI VPA and QR.
14. Migration: `members` + related, indexes, RLS, audit triggers. Member CRUD, search, photos, notes, tags, documents, branch access and transfer.
15. Migration: plans, subscriptions with `list`/`agreed` price and the `EXCLUDE` constraint, freezes, status history, coupons. `create_subscription` RPC with the **price-override ceiling**, renewal carrying the negotiated price, freeze, cancel. Status-transition job.
16. Migration: `document_sequences`, invoices, line items, payments, refunds, `payment_provider_events`. Invoice RPC with sequential numbering; payment recording; **UPI pending-confirmation flow, confirmation queue, and confirm/reject RPCs**; dues and discounts reports; printable invoice and receipt.
17. Operations hardening: CSV import, bulk actions, background exports, empty/loading/error states, Playwright suite, `EXPLAIN` pass.
18. Migration: notification tables and quotas. Provider *interface* + mock + in-app provider. Outbox writes wired into existing services. Dispatcher Edge Function + pg_cron. **Prove the pipeline end to end with the mock before touching a real vendor.**
19. Real providers **inside Edge Functions only**: Meta Cloud / Gupshup, MSG91 / Twilio, Resend. Delivery webhooks, retry/backoff, circuit breaker, failed-message UI, templates with approval and DLT state, event config with inheritance, preferences and opt-out, quota enforcement and spend reporting, scheduled reminder jobs.
20. Dashboards, rollups, reports, audit viewer.
21. Member portal, then **MVP 2 attendance**, then online payments and the tax engine, then platform billing.

**Steps 1–8 are the foundation and must not be reordered or compressed.** Everything after step 8 is comparatively cheap to change; nothing before it is.

