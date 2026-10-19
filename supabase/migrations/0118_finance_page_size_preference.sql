-- Personal preference; existing user_preferences RLS keeps it per user.
alter table public.user_preferences
  add column if not exists finance_page_size integer not null default 25
  constraint user_preferences_finance_page_size_check
  check (finance_page_size in (10, 25, 50, 100));

comment on column public.user_preferences.finance_page_size is
  'Saved number of rows per page in finance lists (Transactions and Reports tables).';
