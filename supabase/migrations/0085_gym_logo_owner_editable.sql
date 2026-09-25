-- 0085 — gym owners can change their own logo again.
--
-- organizations_lock_identity_fields (the trigger this app's own code
-- comments describe — src/features/settings/actions.ts,
-- src/features/settings/components/GymProfileForm.tsx and GymLogoUpload.tsx
-- all reference it by name) has never been checked into this repo's own
-- migrations. It was hand-added directly against the live database — the
-- same undocumented-SQL-Editor-paste pattern CLAUDE.md has flagged many
-- times before for other objects. At some point its protected-column set
-- grew to also cover `logo_url`, so every owner-initiated logo upload
-- (replaceGymLogo, features/settings/actions.ts) now fails with "Gym logo
-- can only be changed by MyFitDesk Admin." — even though `logo_url` was
-- always meant to stay freely owner-editable: GymLogoUpload.tsx's own doc
-- comment says outright it is "NOT gated behind
-- organizations_lock_identity_fields ... that trigger never covered
-- logo_url".
--
-- This redefines the trigger from scratch, scoped to exactly what this
-- app's own code has always documented as locked-after-onboarding: name,
-- address_line, country, state, city, postal_code (see GymProfileForm's
-- `addressLocked`/`geoLocked` and the "Gym identity fields ... collected
-- once ... and locked afterward" comments in actions.ts). Every other
-- column — logo_url included, along with contact_phone/contact_email/
-- opens_at/closes_at/default_timezone/default_currency, all of which
-- GymProfileForm already lets an owner edit directly with no "contact
-- MyFitDesk Admin" step — is left completely unrestricted by this trigger.
--
-- A locked field's own guard only fires once it has actually been set (old
-- value not null) and is genuinely changing — an org that onboarded before
-- a given field existed can still fill it in once, matching
-- updateGymProfile's own ".nullish() means first-time set" assumption.
--
-- `current_user = 'postgres'` bypasses entirely, the same convention
-- app.payments_money_is_immutable already uses (migration 0055) for exactly
-- this reason: every SECURITY DEFINER admin RPC (admin_update_organization_
-- profile, admin_update_gym_logo, admin_suspend_organization, ... in the
-- admin_myfitdesk repo) is owned by `postgres` by default, so a platform
-- admin's own writes to these same columns are unaffected by this change.

create or replace function app.organizations_lock_identity_fields()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user = 'postgres' then
    return new;
  end if;

  if old.name is not null and new.name is distinct from old.name then
    raise exception 'Gym name can only be changed by MyFitDesk Admin.' using errcode = '42501';
  end if;
  if old.address_line is not null and new.address_line is distinct from old.address_line then
    raise exception 'Gym address can only be changed by MyFitDesk Admin.' using errcode = '42501';
  end if;
  if old.country is not null and new.country is distinct from old.country then
    raise exception 'Gym country can only be changed by MyFitDesk Admin.' using errcode = '42501';
  end if;
  if old.state is not null and new.state is distinct from old.state then
    raise exception 'Gym state can only be changed by MyFitDesk Admin.' using errcode = '42501';
  end if;
  if old.city is not null and new.city is distinct from old.city then
    raise exception 'Gym city can only be changed by MyFitDesk Admin.' using errcode = '42501';
  end if;
  if old.postal_code is not null and new.postal_code is distinct from old.postal_code then
    raise exception 'Gym postal code can only be changed by MyFitDesk Admin.' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Drop whatever the live trigger currently points at (any schema) before
-- recreating it against the function above — the trigger name is unique
-- per table regardless of which function it invoked.
drop trigger if exists organizations_lock_identity_fields on organizations;
drop function if exists public.organizations_lock_identity_fields() cascade;

create trigger organizations_lock_identity_fields
  before update on organizations
  for each row execute function app.organizations_lock_identity_fields();
