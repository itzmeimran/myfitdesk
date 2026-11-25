-- Support the auth.users foreign key used to preserve who last changed a
-- WhatsApp contact preference. Only rows with an actor need index entries.

create index if not exists whatsapp_contact_preferences_updated_by_idx
  on public.whatsapp_contact_preferences (updated_by)
  where updated_by is not null;
