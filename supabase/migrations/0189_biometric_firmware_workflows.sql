-- Workflow selection is independent of model enrollment capabilities.
alter table public.biometric_devices
  add column requires_verified_workflow boolean not null default false;

create table app.biometric_firmware_workflows (
  id uuid primary key default gen_random_uuid(),
  model_key text not null references app.biometric_device_models(model_key) on delete cascade,
  firmware text not null check (btrim(firmware) <> ''),
  workflow text not null check (workflow in ('acc', 'tna_expires_v1')),
  status text not null default 'trial' check (status in ('trial', 'verified', 'ended')),
  device_id uuid references public.biometric_devices(id) on delete set null,
  member_id uuid references public.members(id) on delete set null,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  check ((status = 'trial') = (finished_at is null))
);

create unique index biometric_firmware_workflow_current
  on app.biometric_firmware_workflows (model_key, firmware) where status in ('trial', 'verified');
create unique index biometric_firmware_workflow_trial_device
  on app.biometric_firmware_workflows (device_id) where status = 'trial';
create index biometric_firmware_workflows_device on app.biometric_firmware_workflows (device_id);
create index biometric_firmware_workflows_member on app.biometric_firmware_workflows (member_id);
create index biometric_firmware_workflows_model on app.biometric_firmware_workflows (model_key);
alter table app.biometric_firmware_workflows enable row level security;
alter table app.biometric_firmware_workflows force row level security;
revoke all on app.biometric_firmware_workflows from public, anon, authenticated, service_role;

-- Preserve the installed devices' behavior. A new custom model starts in review
-- when linked, including when a currently unclassified device is assigned to it.
create function app.require_new_biometric_model_workflow()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if new.device_model is not null
    and new.device_model not in ('eSSL K90 Pro', 'eSSL X990', 'eSSL AIFace Orcus')
    and (tg_op = 'INSERT' or new.device_model is distinct from old.device_model) then
    new.requires_verified_workflow := true;
  end if;
  return new;
end $$;
create trigger require_new_biometric_model_workflow
  before insert or update of device_model on public.biometric_devices
  for each row execute function app.require_new_biometric_model_workflow();

create function app.biometric_member_workflow(p_device uuid, p_member uuid)
returns text language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(w.workflow, case when not d.requires_verified_workflow then
    case when d.push_dialect = 'acc' then 'acc'
      when d.push_dialect = 'tna' and d.device_model is not null
        and d.validity_command_profile = 'tna_expires_v1' and d.validity_profile_verified_at is not null
      then 'tna_expires_v1' end
    end)
  from public.biometric_devices d
  left join app.biometric_firmware_workflows w on w.model_key = d.device_model and w.firmware = d.firmware
    and ((w.workflow = 'acc' and d.push_dialect = 'acc')
      or (w.workflow = 'tna_expires_v1' and d.push_dialect = 'tna'))
    and (w.status = 'verified' or (
      w.status = 'trial' and w.device_id = d.id and w.member_id = p_member
      and exists (select 1 from public.members m
        where m.id = w.member_id and m.organization_id = d.organization_id and m.branch_id = d.branch_id)
    ))
  where d.id = p_device and d.status = 'active'
$$;

create or replace function app.biometric_validity_supported(p_device uuid)
returns boolean language sql stable security definer set search_path = 'public', 'app', 'pg_temp' as $$
  select app.biometric_member_workflow(p_device, null) is not null
$$;

create function app.biometric_workflow_allows_write(p_device uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select coalesce((select not d.requires_verified_workflow
    or app.biometric_member_workflow(d.id, p_member) is not null
    from public.biometric_devices d where d.id = p_device), false)
$$;

-- The existing identity guard continues to assemble the command and stamp the
-- verified inventory snapshot. Enforce the trial for queued and dispatched writes.
create function app.guard_biometric_workflow_command()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare v_device uuid;
begin
  if new.kind not in ('upsert_user', 'authorize_user', 'enroll_face', 'enroll_fingerprint', 'enroll_card') then
    return new;
  end if;
  select d.id into v_device from public.biometric_devices d
    where d.serial = new.device_serial and d.organization_id = new.organization_id;
  if v_device is not null and not app.biometric_workflow_allows_write(v_device, new.member_id) then
    raise exception 'This firmware needs a verified workflow or a trial for this member.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger zz_guard_biometric_workflow_command
  before insert on public.biometric_device_commands
  for each row execute function app.guard_biometric_workflow_command();

-- Keep existing inventory/credential guards and dispatch behavior. These edits
-- change only which member/device pair can use a given date command.
do $migration$
declare
  change record;
  definition text;
  original text;
begin
  for change in select * from (values
    ('app.biometric_validity_text_for(uuid,text,date,date,text)',
     'declare d public.biometric_devices%rowtype;',
     'declare d public.biometric_devices%rowtype; workflow text;'),
    ('app.biometric_validity_text_for(uuid,text,date,date,text)',
     'if d.push_dialect=''acc'' then return app.biometric_validity_text(p_pin,p_start,p_end,p_name); end if;',
     $new$select app.biometric_member_workflow(d.id, e.member_id) into workflow
       from public.biometric_device_enrollments e
       where e.device_id = d.id and e.enrollment_id = p_pin and e.enabled and e.member_id is not null;
     workflow := coalesce(workflow, app.biometric_member_workflow(d.id, null));
     if workflow = 'acc' then return app.biometric_validity_text(p_pin,p_start,p_end,p_name); end if;$new$),
    ('app.biometric_validity_text_for(uuid,text,date,date,text)',
     $old$if d.push_dialect='tna' and d.device_model is not null and d.validity_command_profile='tna_expires_v1'
    and d.validity_profile_verified_at is not null then$old$,
     'if workflow = ''tna_expires_v1'' then'),
    ('app.biometric_upsert_text_for_device(uuid,text,text,uuid)',
     $old$if d.push_dialect<>'tna' or d.device_model is null or d.validity_command_profile<>'tna_expires_v1'
    or d.validity_profile_verified_at is null then$old$,
     'if app.biometric_member_workflow(d.id, p_member_id) is distinct from ''tna_expires_v1'' then'),
    ('app.queue_member_validity(uuid,text)',
     'and app.biometric_validity_supported(x.id)',
     'and app.biometric_member_workflow(x.id, m.id) is not null'),
    ('app.reconcile_biometric_validity(uuid)',
     'app.biometric_validity_supported(d.id) and m.deleted_at is null',
     'app.biometric_member_workflow(d.id, e.member_id) is not null and m.deleted_at is null'),
    ('public.claim_next_biometric_command(text)',
     'and (kind<>''set_validity'' or app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id))',
     $new$and (kind <> 'set_validity' or app.biometric_member_workflow(v_dev.id, member_id) is not null
       or (not v_dev.requires_verified_workflow and app.biometric_validity_trial_allowed(id)))
     and (kind not in ('upsert_user', 'authorize_user', 'enroll_face', 'enroll_fingerprint', 'enroll_card')
       or app.biometric_workflow_allows_write(v_dev.id, member_id))$new$),
    ('public.claim_next_biometric_command(text)',
     'and v_dev.push_dialect=''acc'' and v_cmd.member_id is not null then',
     'and v_cmd.member_id is not null and (v_dev.push_dialect = ''acc'' or app.biometric_member_workflow(v_dev.id, v_cmd.member_id) is not null) then')
  ) as changes(signature, before_text, after_text)
  loop
    definition := pg_get_functiondef(change.signature::regprocedure);
    original := replace(definition, change.before_text, '');
    if length(definition) - length(original) <> length(change.before_text) then
      raise exception 'Unexpected Smart Access definition for %', change.signature;
    end if;
    execute replace(definition, change.before_text, change.after_text);
  end loop;
end $migration$;

revoke all on function app.require_new_biometric_model_workflow(),
  app.biometric_member_workflow(uuid, uuid), app.biometric_workflow_allows_write(uuid, uuid),
  app.guard_biometric_workflow_command()
from public, anon, authenticated, service_role;
