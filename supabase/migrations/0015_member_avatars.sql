-- Member profile pictures. Public bucket (photos aren't sensitive the way
-- payment/auth data is) but still RLS-gated for writes so one org can't
-- overwrite another's member photos — path convention is
-- member-avatars/{organization_id}/{member_id}-{timestamp}.{ext}, and every
-- policy below checks that the first path segment is an org the caller
-- belongs to via the same app.current_user_org_ids() helper every other
-- table's RLS already uses.
insert into storage.buckets (id, name, public)
values ('member-avatars', 'member-avatars', true)
on conflict (id) do nothing;

create policy "member_avatars_read" on storage.objects for select
  using (bucket_id = 'member-avatars');

create policy "member_avatars_insert" on storage.objects for insert
  with check (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1]::uuid = any (app.current_user_org_ids())
  );

create policy "member_avatars_update" on storage.objects for update
  using (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1]::uuid = any (app.current_user_org_ids())
  );

create policy "member_avatars_delete" on storage.objects for delete
  using (
    bucket_id = 'member-avatars'
    and (storage.foldername(name))[1]::uuid = any (app.current_user_org_ids())
  );

alter table public.members add column avatar_url text;
