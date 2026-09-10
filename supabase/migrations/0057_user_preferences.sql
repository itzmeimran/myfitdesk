-- Per-user preferences, separated from every other "settings" concept
-- already in this schema. An audit of the Settings page found four scopes
-- tangled together under one screen:
--
--   * gym/branch configuration  (organizations: name, timezone, currency,
--     contact/address, hours, grace_period_days, week_start) — already
--     correctly org-scoped, unchanged by this migration.
--   * the gym's *member-facing* reminder policy (notification_preferences:
--     renewal/payment reminders, the weekly digest on/off, its channel) —
--     also already correctly org-scoped: it decides whether THIS GYM
--     reminds ITS MEMBERS, not a personal notification setting for the
--     signed-in staff member. Unchanged.
--   * subscription/plan configuration (organization_subscriptions,
--     platform_packages) — controlled by what MyFitDesk package the gym
--     bought, not a setting anyone toggles. Unchanged.
--   * genuinely personal preferences, belonging to the individual
--     authenticated user regardless of which gym they're looking at right
--     now — there was no dedicated storage for these at all. That's what
--     this table is for.
--
-- One row per auth user (not per organization/staff_membership): a
-- preference here is about *this person*, and staff_memberships already
-- proved out the "user can belong to more than one org" case (see
-- get-session-context.ts's own multi-org note) — keying on user_id, not
-- (user_id, organization_id), means a preference follows the person across
-- orgs rather than needing to be re-set per gym. Nothing currently in this
-- table is meaningfully different per-org; if one ever is, it gets its own
-- column with an organization_id, not a reason to re-key the whole table.
--
-- No row means "defaults" — same lazy-row convention notification_preferences
-- already established (see its own migration, 0003, and
-- getNotificationPreferences's comment) — so an existing user needs no
-- backfill and a brand-new user needs no insert trigger. The app's
-- getUserPreferences()/updateUserPreferences() (src/features/preferences/)
-- upsert on first write.
create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,

  -- Notification bell (src/features/notifications/): which of the two
  -- ephemeral, always-recomputed sections the bell shows for this person.
  -- Independent of the persisted `notifications` table's own per-user read
  -- state (notification_reads, migration 0024) — this decides what's
  -- offered in the summary at all, not what's been seen.
  bell_show_expiring boolean not null default true,
  bell_show_pending_payments boolean not null default true,

  -- The weekly owner digest is gated twice: notification_preferences.
  -- weekly_digest_enabled decides whether THIS GYM sends one at all (a gym
  -- policy); this decides whether THIS PERSON, if they're an owner and
  -- therefore a candidate recipient (see digestRecipients() in
  -- src/app/api/cron/reminders/route.ts), personally wants to receive it.
  weekly_digest_opt_in boolean not null default true,

  -- Dashboard display preference: whether the compact plan-usage summary
  -- shows on Overview (src/app/dashboard/page.tsx). Only ever rendered for
  -- an owner regardless of this value — plan/subscription data stays
  -- owner-only (see core/auth/permissions.ts) — but the on/off choice
  -- itself belongs to the viewer, not the org.
  show_plan_usage_widget boolean not null default true,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_updated_at before update on public.user_preferences
  for each row execute function app.set_updated_at();

alter table public.user_preferences enable row level security;
alter table public.user_preferences force row level security;

-- A user may only ever read or write their own row — no organization-scoped
-- exception, unlike almost every other table in this schema. Preferences
-- are not gym data; an owner has no business reading a colleague's, and
-- there is no "owner sees everyone's" carve-out here the way
-- staff_memberships_select has one.
create policy user_preferences_select_own on public.user_preferences for select
  using (user_id = (select auth.uid()));

create policy user_preferences_insert_own on public.user_preferences for insert
  with check (user_id = (select auth.uid()));

create policy user_preferences_update_own on public.user_preferences for update
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
