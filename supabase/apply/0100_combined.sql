-- Personal Members-page default; existing per-user RLS policies still apply.
alter table public.user_preferences
  add column members_page_size integer not null default 30
  check (members_page_size in (3, 5, 6, 10, 25, 30, 50, 100));

notify pgrst, 'reload schema';
