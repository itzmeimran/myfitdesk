-- PASTE-READY: purchase confirmations + one-time member welcome (0158)

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_origin_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_origin_check
  check (origin in (
    'single', 'bulk', 'cron_reminder', 'auto_receipt', 'auto_invoice',
    'auto_welcome', 'owner_notification', 'webhook_inbound'
  ));

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_auto_welcome_shape_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_auto_welcome_shape_check
  check (
    origin <> 'auto_welcome'
    or (
      direction = 'outbound'
      and member_id is not null
      and subscription_id is not null
      and template_key = 'welcome_member'
    )
  );

create unique index if not exists whatsapp_messages_auto_welcome_uq
  on public.whatsapp_messages (organization_id, member_id)
  where origin = 'auto_welcome';

create or replace function app.require_enabled_automation_for_whatsapp_debit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reason = 'consumption' and exists (
    select 1
    from public.whatsapp_messages m
    where m.id = new.message_id
      and m.organization_id = new.organization_id
      and m.origin in ('auto_receipt', 'cron_reminder', 'auto_welcome')
  ) and not exists (
    select 1
    from public.whatsapp_integrations i
    where i.organization_id = new.organization_id
      and i.auto_notifications_enabled
  ) then
    raise exception 'WhatsApp automation is off. Add credits, then turn automation back on.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function app.require_enabled_automation_for_whatsapp_debit()
  from public, anon, authenticated;
