-- Production only: project clbphruocsqsmklmrloq (myfitdesk.app).
-- Temporarily move every production gym's daily brief to 2:00 pm IST.
-- Run for the October 1, 2026 test; restore 06:00 after delivery is confirmed.
-- This changes the recurring preference; it does not send immediately.
begin;

do $guard$
begin
  if (now() at time zone 'Asia/Kolkata')::date <> date '2026-10-01' then
    raise exception 'This script is only for the October 1, 2026 brief test';
  end if;
  if not exists (
    select 1 from public.organizations
    where id = '0eb94570-a7d3-4f24-b610-4867768fbbb1'::uuid
      and name = 'Titans Arena'
  ) then
    raise exception 'Expected production organization not found; check the Supabase project';
  end if;
end;
$guard$;

update public.owner_whatsapp_automation_settings
set daily_brief_time = time '14:00';

select o.name, s.daily_brief_enabled, s.daily_brief_time,
  o.default_timezone,
  timestamp '2026-10-01 14:00' at time zone 'Asia/Kolkata' as test_time_utc
from public.organizations o
join public.owner_whatsapp_automation_settings s on s.organization_id = o.id
order by o.name;

commit;
