-- Existing gyms keep their first-membership welcomes under the master switch.
alter table public.whatsapp_integrations
  add column if not exists welcome_enabled boolean not null default true;

create or replace function app.require_enabled_automation_for_whatsapp_debit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reason = 'consumption' and exists (
    select 1 from public.whatsapp_messages m
    where m.id = new.message_id and m.organization_id = new.organization_id
      and m.origin in ('auto_receipt', 'cron_reminder', 'auto_welcome')
      and not exists (
        select 1 from public.whatsapp_integrations i
        where i.organization_id = m.organization_id
          and i.auto_notifications_enabled
          and (m.origin <> 'auto_welcome' or i.welcome_enabled)
      )
  ) then
    raise exception 'WhatsApp automation is off for this message.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
