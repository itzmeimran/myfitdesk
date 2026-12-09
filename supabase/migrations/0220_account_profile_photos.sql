-- Keep photo bytes out of the preferences query used by every dashboard page.
alter table public.user_preferences add column profile_photo_revision uuid;

create table public.account_profile_photos (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision uuid not null,
  photo bytea not null check (
    octet_length(photo) between 12 and 524288
    and substring(photo from 1 for 4) = decode('52494646', 'hex')
    and substring(photo from 9 for 4) = decode('57454250', 'hex')
  )
);

alter table public.account_profile_photos enable row level security;
alter table public.account_profile_photos force row level security;
revoke all on public.account_profile_photos from public, anon, authenticated;
grant select, insert, update on public.account_profile_photos to authenticated;
create policy account_photo_own on public.account_profile_photos for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Publish the new image URL in the same transaction as the image replacement.
create function app.account_photo_revision_changed() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.user_preferences (user_id, profile_photo_revision)
    values (new.user_id, new.revision)
    on conflict (user_id) do update set profile_photo_revision = excluded.profile_photo_revision;
  return new;
end;
$$;
revoke all on function app.account_photo_revision_changed() from public, anon, authenticated;
create trigger account_photo_revision_changed after insert or update on public.account_profile_photos
  for each row execute function app.account_photo_revision_changed();
