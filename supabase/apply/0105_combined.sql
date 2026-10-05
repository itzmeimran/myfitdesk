-- Personal preference; existing user_preferences RLS keeps it per user.
alter table public.user_preferences
  add column whatsapp_history_page_size integer not null default 25
  constraint user_preferences_whatsapp_history_page_size_check
  check (whatsapp_history_page_size between 1 and 500);

comment on column public.user_preferences.whatsapp_history_page_size is
  'Saved number of records per page in WhatsApp History (messages, credit ledger and purchases).';
