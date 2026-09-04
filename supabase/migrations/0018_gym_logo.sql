-- Gym logo upload — same shape as member-avatars (migration 0015): a
-- public read bucket (a gym's logo isn't sensitive), RLS-gated writes so
-- one org can't touch another's logo, path convention
-- gym-logos/{organization_id}/logo-{timestamp}.{ext}. Unlike member
-- avatars (any staff/owner can add a member photo), only an owner can
-- change the gym's own logo — matches updateGymProfile's existing
-- owner-only gate on every other gym-profile field, enforced here at the
-- storage layer too via app.is_owner(), not just in the Server Action.
insert into storage.buckets (id, name, public)
values ('gym-logos', 'gym-logos', true)
on conflict (id) do nothing;

create policy "gym_logos_read" on storage.objects for select
  using (bucket_id = 'gym-logos');

create policy "gym_logos_insert" on storage.objects for insert
  with check (
    bucket_id = 'gym-logos'
    and app.is_owner((storage.foldername(name))[1]::uuid)
  );

create policy "gym_logos_update" on storage.objects for update
  using (
    bucket_id = 'gym-logos'
    and app.is_owner((storage.foldername(name))[1]::uuid)
  );

create policy "gym_logos_delete" on storage.objects for delete
  using (
    bucket_id = 'gym-logos'
    and app.is_owner((storage.foldername(name))[1]::uuid)
  );

alter table public.organizations add column logo_url text;
