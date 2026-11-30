-- Only backup/restore network registrations populate this list. Browser sign-ins,
-- terminal observations and unconfirmed challenges never add an address.
create table app.biometric_backup_approved_networks (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  organization_id uuid not null,
  serial text not null,
  peer inet not null check (masklen(peer)=case family(peer) when 4 then 32 else 128 end),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (device_id,organization_id,serial,peer)
);
alter table app.biometric_backup_approved_networks enable row level security;
revoke all on app.biometric_backup_approved_networks from public,anon,authenticated,service_role;

create function app.biometric_backup_network_approved(p_device uuid,p_org uuid,p_serial text,p_peer inet)
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from app.biometric_backup_approved_networks n
    where (n.device_id,n.organization_id,n.serial,n.peer)=(p_device,p_org,p_serial,p_peer))
$$;
revoke all on function app.biometric_backup_network_approved(uuid,uuid,text,inet) from public,anon,authenticated,service_role;

-- source_ip remains the explicitly configured or owner-confirmed address.
-- Track returns separately so an old queued backup gets time to run without
-- changing who approved a connection or when they approved it.
alter table app.k90_fingerprint_relays add column last_job_peer inet, add column network_resumed_at timestamptz;

create function app.k90_record_registered_network()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='DELETE' then
    delete from app.biometric_backup_approved_networks where device_id=old.device_id;
  else
    insert into app.biometric_backup_approved_networks(device_id,organization_id,serial,peer)
    select d.id,d.organization_id,d.serial,new.source_ip from public.biometric_devices d
    where d.id=new.device_id
    on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function app.k90_record_registered_network() from public,anon,authenticated,service_role;
create trigger k90_record_registered_network after insert or update of source_ip or delete on app.k90_fingerprint_relays
for each row execute function app.k90_record_registered_network();

insert into app.biometric_backup_approved_networks(device_id,organization_id,serial,peer)
select d.id,d.organization_id,d.serial,r.source_ip from app.k90_fingerprint_relays r
join public.biometric_devices d on d.id=r.device_id
where masklen(r.source_ip)=case family(r.source_ip) when 4 then 32 else 128 end;

create function app.clear_reassigned_backup_networks()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  delete from app.biometric_backup_approved_networks where device_id=old.id;
  delete from app.k90_pending_networks where device_id=old.id;
  return null;
end;
$$;
revoke all on function app.clear_reassigned_backup_networks() from public,anon,authenticated,service_role;
create trigger clear_reassigned_backup_networks after update of organization_id,serial on public.biometric_devices
for each row when ((old.organization_id,old.serial) is distinct from (new.organization_id,new.serial))
execute function app.clear_reassigned_backup_networks();

-- Retain 0210's active device, relay token, owner and fresh same-network proof
-- checks. Change only the lookup of trusted peers and the queued-backup clock.
do $migration$
declare
  relay regprocedure:='public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)'::regprocedure;
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('public.pending_k90_network_changes(uuid)'::regprocedure,
     'r.source_ip<>n.peer','not app.biometric_backup_network_approved(n.device_id,n.organization_id,n.serial,n.peer)'),
    ('public.confirm_k90_network_change(uuid,uuid,uuid,uuid)'::regprocedure,
     'r.source_ip<>n.peer','not app.biometric_backup_network_approved(n.device_id,n.organization_id,n.serial,n.peer)'),
    (relay,'n.peer<>network.source_ip','not app.biometric_backup_network_approved(n.device_id,n.organization_id,n.serial,n.peer)'),
    (relay,'if network.source_ip<>p_peer then',
     'if not app.biometric_backup_network_approved(device.id,device.organization_id,device.serial,p_peer) then'),
    (relay,'    delete from app.k90_pending_networks where device_id=device.id;',
     $new$    delete from app.k90_pending_networks where device_id=device.id;
    if found or p_peer<>coalesce(network.last_job_peer,network.source_ip) then
      update app.k90_fingerprint_relays set last_job_peer=p_peer,network_resumed_at=clock_timestamp()
      where device_id=device.id returning * into network;
    end if;$new$),
    (relay,'network.confirmed_at is null or j.created_at>network.confirmed_at',
     $new$j.created_at>coalesce(greatest(network.confirmed_at,network.network_resumed_at),'-infinity'::timestamptz)$new$)
  ) as edits(signature,before_text,after_text)
  loop
    definition:=pg_get_functiondef(patch.signature);
    if length(definition)-length(replace(definition,patch.before_text,''))<>length(patch.before_text) then
      raise exception 'Unexpected backup network check in %',patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end;
$migration$;
