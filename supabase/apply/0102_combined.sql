-- Members page now defaults to 50 rows per page (was 30, migration 0100).
-- Rows still holding the old default move with it; any other choice is kept.
alter table public.user_preferences
  alter column members_page_size set default 50;

update public.user_preferences
set members_page_size = 50
where members_page_size = 30;

notify pgrst, 'reload schema';
