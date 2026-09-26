-- Existing owners may have supplied only the required gym contact phone
-- during onboarding, leaving the optional staff_memberships.phone_e164 null.
-- Backfill that number so the owner can use the same WhatsApp OTP login as
-- staff. Only unambiguous phone->auth-user mappings are updated: when two
-- different owner identities somehow share one gym contact number, neither
-- is changed and email/password remains available.

update public.staff_memberships s
set phone_e164 = o.contact_phone
from public.organizations o
where s.organization_id = o.id
  and s.role = 'owner'
  and s.phone_e164 is null
  and o.contact_phone is not null
  and (
    select count(distinct candidate.user_id)
    from public.staff_memberships candidate
    join public.organizations candidate_org
      on candidate_org.id = candidate.organization_id
    where candidate.role = 'owner'
      and candidate_org.contact_phone = o.contact_phone
  ) = 1
  and not exists (
    select 1
    from public.staff_memberships existing
    where existing.phone_e164 = o.contact_phone
      and existing.user_id <> s.user_id
  );
