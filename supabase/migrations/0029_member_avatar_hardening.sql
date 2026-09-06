-- Avatar upload hardening (see CLAUDE.md's "Avatar upload hardening" note):
-- avatars are now processed server-side (resize/compress to WebP via Sharp)
-- before they ever reach Storage, so every object this app itself writes to
-- member-avatars is already small and already image/webp. This migration
-- adds the column that makes safe replacement/cleanup possible, and locks
-- the bucket down to match what the app now actually produces — a second,
-- storage-layer backstop in case something ever reaches this bucket's
-- insert policy directly rather than through the app's own upload action.

-- The actual storage key for a member's current avatar (e.g.
-- "{organization_id}/{member_id}/{timestamp}.webp"), distinct from
-- avatar_url (the public URL derived from it). Replacing/removing an avatar
-- needs to delete the *exact* previous object, and deriving a storage key
-- by parsing it back out of a public URL is exactly the kind of "unsafe
-- derivation" this column exists to avoid — the key is recorded once, at
-- upload time, and read back from here instead.
alter table public.members add column avatar_path text;

-- Defense in depth, not the primary control (that's still
-- member_avatars_insert's RLS check, migration 0015): bounds what can ever
-- be stored in this bucket even if a request reaches Storage's own API
-- directly with a valid session, bypassing the app's own Sharp pipeline and
-- its 5 MB original-upload check entirely. 2 MB comfortably covers a
-- processed 400x400 WebP (typically tens to a few hundred KB) with room to
-- spare, while still being far below an unprocessed multi-MB photo.
update storage.buckets
set file_size_limit = 2097152, -- 2 MB
    allowed_mime_types = array['image/webp']
where id = 'member-avatars';
