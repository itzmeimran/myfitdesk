-- Organization-scoped WhatsApp permission and STOP handling.
--
-- Absence of a preference row, or status = 'unknown', is deliberately not
-- affirmative consent. It preserves the application's existing delivery
-- behaviour while making recorded permission and opt-out evidence explicit.

alter table public.members
  add column if not exists whatsapp_permission_status text not null default 'unknown';

alter table public.leads
  add column if not exists whatsapp_permission_status text not null default 'unknown',
  add column if not exists whatsapp_opt_out boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'members_whatsapp_permission_status_check'
      and conrelid = 'public.members'::regclass
  ) then
    alter table public.members add constraint members_whatsapp_permission_status_check
      check (whatsapp_permission_status in ('unknown', 'opted_in', 'opted_out'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'leads_whatsapp_permission_status_check'
      and conrelid = 'public.leads'::regclass
  ) then
    alter table public.leads add constraint leads_whatsapp_permission_status_check
      check (whatsapp_permission_status in ('unknown', 'opted_in', 'opted_out'));
  end if;
end;
$$;

update public.members
set whatsapp_permission_status = 'opted_out'
where whatsapp_opt_out = true
  and whatsapp_permission_status <> 'opted_out';

create table if not exists public.whatsapp_contact_preferences (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  phone_e164 text not null,
  status text not null,
  source text not null,
  subject_type text,
  subject_id uuid,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, phone_e164),
  constraint whatsapp_contact_preferences_phone_check
    check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  constraint whatsapp_contact_preferences_status_check
    check (status in ('unknown', 'opted_in', 'opted_out')),
  constraint whatsapp_contact_preferences_source_check
    check (source in ('manual_member', 'manual_lead', 'inbound_stop', 'legacy_member_opt_out')),
  constraint whatsapp_contact_preferences_subject_check
    check (
      (subject_type is null and subject_id is null)
      or (subject_type in ('member', 'lead') and subject_id is not null)
    )
);

create table if not exists public.whatsapp_contact_preference_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  phone_e164 text not null,
  previous_status text,
  new_status text not null,
  source text not null,
  subject_type text,
  subject_id uuid,
  actor_user_id uuid references auth.users(id) on delete set null,
  inbound_meta_message_id text,
  occurred_at timestamptz not null default now(),
  constraint whatsapp_contact_preference_events_phone_check
    check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  constraint whatsapp_contact_preference_events_previous_status_check
    check (previous_status is null or previous_status in ('unknown', 'opted_in', 'opted_out')),
  constraint whatsapp_contact_preference_events_new_status_check
    check (new_status in ('unknown', 'opted_in', 'opted_out')),
  constraint whatsapp_contact_preference_events_source_check
    check (source in ('manual_member', 'manual_lead', 'inbound_stop', 'legacy_member_opt_out')),
  constraint whatsapp_contact_preference_events_subject_check
    check (
      (subject_type is null and subject_id is null)
      or (subject_type in ('member', 'lead') and subject_id is not null)
    ),
  constraint whatsapp_contact_preference_events_inbound_check
    check (
      (source = 'inbound_stop' and inbound_meta_message_id is not null)
      or (source <> 'inbound_stop' and inbound_meta_message_id is null)
    )
);

create index if not exists whatsapp_contact_preference_events_contact_idx
  on public.whatsapp_contact_preference_events (organization_id, phone_e164, occurred_at desc);
create index if not exists whatsapp_contact_preference_events_actor_idx
  on public.whatsapp_contact_preference_events (actor_user_id)
  where actor_user_id is not null;
create unique index if not exists whatsapp_contact_preference_events_inbound_uidx
  on public.whatsapp_contact_preference_events (organization_id, inbound_meta_message_id)
  where inbound_meta_message_id is not null;

alter table public.whatsapp_contact_preferences enable row level security;
alter table public.whatsapp_contact_preference_events enable row level security;

drop policy if exists whatsapp_contact_preferences_select on public.whatsapp_contact_preferences;
create policy whatsapp_contact_preferences_select
  on public.whatsapp_contact_preferences for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and (select app.is_owner_or_staff(organization_id))
  );

drop policy if exists whatsapp_contact_preference_events_select on public.whatsapp_contact_preference_events;
create policy whatsapp_contact_preference_events_select
  on public.whatsapp_contact_preference_events for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and (select app.is_owner_or_staff(organization_id))
  );

revoke all on public.whatsapp_contact_preferences from public, anon, authenticated;
revoke all on public.whatsapp_contact_preference_events from public, anon, authenticated;
grant select on public.whatsapp_contact_preferences to authenticated;
grant select on public.whatsapp_contact_preference_events to authenticated;
grant select on public.whatsapp_contact_preferences to service_role;
grant select on public.whatsapp_contact_preference_events to service_role;

-- Preserve existing explicit member opt-outs as current state and immutable
-- evidence. Existing non-opted-out contacts remain unknown, not opted in.
insert into public.whatsapp_contact_preferences (
  organization_id, phone_e164, status, source, subject_type, subject_id, updated_at
)
select m.organization_id, m.phone_e164, 'opted_out', 'legacy_member_opt_out', 'member', m.id, m.updated_at
from public.members m
where m.whatsapp_opt_out = true and m.phone_e164 is not null
on conflict (organization_id, phone_e164) do update
set status = 'opted_out',
    source = 'legacy_member_opt_out',
    subject_type = 'member',
    subject_id = excluded.subject_id,
    updated_by = null,
    updated_at = excluded.updated_at;

insert into public.whatsapp_contact_preference_events (
  organization_id, phone_e164, previous_status, new_status, source,
  subject_type, subject_id, occurred_at
)
select m.organization_id, m.phone_e164, null, 'opted_out', 'legacy_member_opt_out',
       'member', m.id, m.updated_at
from public.members m
where m.whatsapp_opt_out = true and m.phone_e164 is not null
  and not exists (
    select 1 from public.whatsapp_contact_preference_events e
    where e.organization_id = m.organization_id
      and e.phone_e164 = m.phone_e164
      and e.source = 'legacy_member_opt_out'
  );

create or replace function app.apply_whatsapp_preference_to_person()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if new.phone_e164 is null then
    new.whatsapp_permission_status := 'unknown';
    new.whatsapp_opt_out := false;
    return new;
  end if;

  select p.status into v_status
  from public.whatsapp_contact_preferences p
  where p.organization_id = new.organization_id
    and p.phone_e164 = new.phone_e164;

  new.whatsapp_permission_status := coalesce(v_status, 'unknown');
  new.whatsapp_opt_out := coalesce(v_status = 'opted_out', false);
  return new;
end;
$$;

revoke execute on function app.apply_whatsapp_preference_to_person() from public, anon, authenticated, service_role;

drop trigger if exists members_apply_whatsapp_preference on public.members;
create trigger members_apply_whatsapp_preference
before insert or update of phone_e164 on public.members
for each row execute function app.apply_whatsapp_preference_to_person();

drop trigger if exists leads_apply_whatsapp_preference on public.leads;
create trigger leads_apply_whatsapp_preference
before insert or update of phone_e164 on public.leads
for each row execute function app.apply_whatsapp_preference_to_person();

create or replace function public.set_whatsapp_contact_preference(
  p_organization_id uuid,
  p_phone_e164 text,
  p_status text,
  p_source text,
  p_subject_type text default null,
  p_subject_id uuid default null,
  p_inbound_meta_message_id text default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce((select auth.role()), '');
  v_actor uuid := (select auth.uid());
  v_previous_status text;
  v_event_count integer := 0;
begin
  if p_phone_e164 is null or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'A valid E.164 phone number is required.' using errcode = '22023';
  end if;
  if p_status not in ('unknown', 'opted_in', 'opted_out') then
    raise exception 'Invalid WhatsApp permission status.' using errcode = '22023';
  end if;
  if p_inbound_meta_message_id is not null and char_length(p_inbound_meta_message_id) > 255 then
    raise exception 'Invalid inbound WhatsApp message id.' using errcode = '22023';
  end if;
  if p_subject_type is null <> (p_subject_id is null) or
     (p_subject_type is not null and p_subject_type not in ('member', 'lead')) then
    raise exception 'Invalid WhatsApp preference subject.' using errcode = '22023';
  end if;

  if v_role = 'service_role' then
    if p_source <> 'inbound_stop' or p_status <> 'opted_out' or p_inbound_meta_message_id is null then
      raise exception 'Service calls are limited to evidenced inbound STOP requests.' using errcode = '42501';
    end if;
  elsif v_role = 'authenticated' then
    if p_source not in ('manual_member', 'manual_lead') or p_inbound_meta_message_id is not null then
      raise exception 'Invalid manual WhatsApp preference source.' using errcode = '42501';
    end if;
    if not (
      p_organization_id = any (app.current_user_org_ids())
      and (select app.is_owner_or_staff(p_organization_id))
    ) then
      raise exception 'Not authorized to manage this WhatsApp contact.' using errcode = '42501';
    end if;
  else
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_source = 'manual_member' and (p_subject_type <> 'member' or not exists (
    select 1 from public.members m
    where m.id = p_subject_id and m.organization_id = p_organization_id and m.phone_e164 = p_phone_e164
  )) then
    raise exception 'The member does not match this WhatsApp contact.' using errcode = '22023';
  end if;
  if p_source = 'manual_lead' and (p_subject_type <> 'lead' or not exists (
    select 1 from public.leads l
    where l.id = p_subject_id and l.organization_id = p_organization_id and l.phone_e164 = p_phone_e164
  )) then
    raise exception 'The lead does not match this WhatsApp contact.' using errcode = '22023';
  end if;

  select p.status into v_previous_status
  from public.whatsapp_contact_preferences p
  where p.organization_id = p_organization_id and p.phone_e164 = p_phone_e164
  for update;

  -- Editing unrelated member/lead fields must not manufacture consent
  -- evidence. Only an actual manual state transition is an event.
  if p_source in ('manual_member', 'manual_lead')
     and coalesce(v_previous_status, 'unknown') = p_status then
    return false;
  end if;

  if v_previous_status = 'opted_out' and p_status = 'unknown' then
    raise exception 'Record affirmative permission before re-enabling WhatsApp messages.' using errcode = '22023';
  end if;

  insert into public.whatsapp_contact_preferences (
    organization_id, phone_e164, status, source, subject_type, subject_id, updated_by, updated_at
  ) values (
    p_organization_id, p_phone_e164, p_status, p_source, p_subject_type, p_subject_id, v_actor, now()
  )
  on conflict (organization_id, phone_e164) do update
  set status = excluded.status,
      source = excluded.source,
      subject_type = excluded.subject_type,
      subject_id = excluded.subject_id,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at;

  insert into public.whatsapp_contact_preference_events (
    organization_id, phone_e164, previous_status, new_status, source,
    subject_type, subject_id, actor_user_id, inbound_meta_message_id
  ) values (
    p_organization_id, p_phone_e164, coalesce(v_previous_status, 'unknown'), p_status, p_source,
    p_subject_type, p_subject_id, v_actor, p_inbound_meta_message_id
  )
  on conflict (organization_id, inbound_meta_message_id)
    where inbound_meta_message_id is not null do nothing;
  get diagnostics v_event_count = row_count;

  update public.members
  set whatsapp_permission_status = p_status,
      whatsapp_opt_out = (p_status = 'opted_out')
  where organization_id = p_organization_id and phone_e164 = p_phone_e164
    and (whatsapp_permission_status, whatsapp_opt_out)
        is distinct from (p_status, p_status = 'opted_out');

  update public.leads
  set whatsapp_permission_status = p_status,
      whatsapp_opt_out = (p_status = 'opted_out')
  where organization_id = p_organization_id and phone_e164 = p_phone_e164
    and (whatsapp_permission_status, whatsapp_opt_out)
        is distinct from (p_status, p_status = 'opted_out');

  if p_status = 'opted_out' then
    update public.whatsapp_messages
    set status = 'skipped',
        error_code = 'CONTACT_OPTED_OUT',
        error_message = 'This contact opted out of WhatsApp messages.',
        next_attempt_at = null,
        locked_at = null
    where organization_id = p_organization_id
      and phone_number_e164 = p_phone_e164
      and direction = 'outbound'
      and status = 'queued';

    update public.bulk_communication_recipients
    set status = 'skipped',
        error_message = 'This contact opted out of WhatsApp messages.',
        attempted_at = coalesce(attempted_at, now()),
        claimed_at = null
    where organization_id = p_organization_id
      and phone_e164 = p_phone_e164
      and status = 'pending';
  end if;

  return v_event_count > 0;
end;
$$;

revoke all on function public.set_whatsapp_contact_preference(
  uuid, text, text, text, text, uuid, text
) from public, anon;
grant execute on function public.set_whatsapp_contact_preference(
  uuid, text, text, text, text, uuid, text
) to authenticated, service_role;

comment on column public.members.whatsapp_permission_status is
  'unknown is not affirmative consent; opted_in is recorded permission; opted_out blocks all gym WhatsApp sends.';
comment on column public.leads.whatsapp_permission_status is
  'unknown is not affirmative consent; opted_in is recorded permission; opted_out blocks all gym WhatsApp sends.';
comment on table public.whatsapp_contact_preferences is
  'Current organization-scoped WhatsApp permission state by phone number.';
comment on table public.whatsapp_contact_preference_events is
  'Immutable evidence of manual permission changes and supported inbound STOP requests.';
