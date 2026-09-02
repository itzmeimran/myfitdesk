-- Reminder toggle groundwork for the Settings screen. Stores on/off
-- preferences only — there is no notification system yet to act on them
-- (no scheduled jobs, no message sending). One row per organization.

create table notification_preferences (
  organization_id uuid primary key references organizations(id) on delete restrict,
  renewal_reminders_enabled boolean not null default false,
  payment_reminders_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on notification_preferences
  for each row execute function app.set_updated_at();

alter table notification_preferences enable row level security;
alter table notification_preferences force row level security;

create policy notification_preferences_select on notification_preferences for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));
create policy notification_preferences_write_owner on notification_preferences for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));
