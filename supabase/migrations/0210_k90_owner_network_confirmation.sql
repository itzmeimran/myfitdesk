-- A terminal poll proposes a network. Only an owner on that network can approve it.
alter table app.k90_fingerprint_relays
  add column confirmed_at timestamptz,
  add column confirmed_by uuid;

create table app.k90_pending_networks (
  device_id uuid primary key references app.k90_fingerprint_relays(device_id) on delete cascade,
  organization_id uuid not null,
  serial text not null,
  peer inet not null,
  challenge uuid not null default gen_random_uuid(),
  last_poll timestamptz not null default clock_timestamp(),
  proof uuid,
  proof_until timestamptz
);
alter table app.k90_pending_networks enable row level security;
revoke all on app.k90_pending_networks from public, anon, authenticated, service_role;

create function public.pending_k90_network_changes(p_organization_id uuid)
returns table(device_id uuid, serial text, challenge uuid)
language sql stable security definer set search_path=pg_catalog as $$
  select n.device_id,n.serial,n.challenge from app.k90_pending_networks n
  join public.biometric_devices d on (d.id,d.organization_id,d.serial)=(n.device_id,n.organization_id,n.serial)
  join app.k90_fingerprint_relays r on r.device_id=d.id and r.enabled_at is not null and r.source_ip<>n.peer
  where d.organization_id=p_organization_id and auth.uid() is not null and app.is_owner(p_organization_id)
    and app.smart_access_active(d.organization_id) and d.status='active' and d.writes_quarantined_at is null
    and d.device_model='eSSL K90 Pro' and d.push_dialect='tna'
    and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))
  order by n.serial
$$;

create function public.confirm_k90_network_change(p_organization_id uuid,p_device_id uuid,p_challenge uuid,p_proof uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare
  target_serial text;
begin
  if auth.uid() is null or not app.is_owner(p_organization_id) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:' || p_device_id::text,0));
  update app.k90_fingerprint_relays r set source_ip=n.peer,confirmed_at=clock_timestamp(),confirmed_by=auth.uid()
    from app.k90_pending_networks n join public.biometric_devices d
      on (d.id,d.organization_id,d.serial)=(n.device_id,n.organization_id,n.serial)
    where r.device_id=p_device_id and r.device_id=d.id and r.enabled_at is not null and r.source_ip<>n.peer
      and d.organization_id=p_organization_id and d.status='active' and d.writes_quarantined_at is null
      and d.device_model='eSSL K90 Pro' and d.push_dialect='tna' and app.smart_access_active(d.organization_id)
      and (d.firmware='Ver 6.60 Apr 13 2022' or app.k90_model_freeze_enabled(d.id))
      and n.challenge=p_challenge and n.proof=p_proof and n.proof_until>clock_timestamp()
      and n.last_poll>clock_timestamp()-interval '5 minutes'
    returning n.serial into target_serial;
  if not found then return false; end if;
  delete from app.k90_pending_networks where device_id=p_device_id;
  perform app.wake_biometric_device(target_serial);
  return true;
end;
$$;
revoke all on function public.pending_k90_network_changes(uuid),public.confirm_k90_network_change(uuid,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.pending_k90_network_changes(uuid),public.confirm_k90_network_change(uuid,uuid,uuid,uuid)
  to authenticated;

-- Preserve the installed queue and its member/backup checks. Move only the IP
-- decision under the device lock shared with owner confirmation.
do $migration$
declare
  definition text:=pg_get_functiondef('public.k90_fingerprint_relay(text,text,inet,text,text,integer,integer,text)'::regprocedure);
  patch record;
begin
  for patch in select * from (values
    ('  device public.biometric_devices%rowtype;',
     '  device public.biometric_devices%rowtype;
  network app.k90_fingerprint_relays%rowtype;
  browser_proof uuid;'),
    ('r.source_ip=p_peer and r.enabled_at',
     'p_peer is not null and masklen(p_peer)=case family(p_peer) when 4 then 32 else 128 end and r.enabled_at'),
    ($old$  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:' || device.id::text,0));$old$,
     $new$  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:' || device.id::text,0));
  select * into network from app.k90_fingerprint_relays r where r.device_id=device.id
    and r.enabled_at is not null and r.token_hash=extensions.digest(p_token,'sha256');
  if not found then return null; end if;

  -- The Worker supplies the browser's edge-observed peer for this operation.
  -- A browser visit cannot create or refresh a terminal observation.
  if p_operation='network_proof' then
    update app.k90_pending_networks n set
      proof=case when n.proof_until>clock_timestamp() then n.proof else gen_random_uuid() end,
      proof_until=clock_timestamp()+interval '2 minutes'
      where n.device_id=device.id and n.organization_id=device.organization_id and n.serial=device.serial
        and n.peer=p_peer and n.peer<>network.source_ip and n.challenge::text=p_pin
        and n.last_poll>clock_timestamp()-interval '5 minutes'
      returning proof into browser_proof;
    if found then return jsonb_build_object('proof',browser_proof); end if;
    return null;
  end if;
  if network.source_ip<>p_peer then
    if p_operation='claim' then
      insert into app.k90_pending_networks as n(device_id,organization_id,serial,peer)
        values(device.id,device.organization_id,device.serial,p_peer)
      on conflict(device_id) do update set organization_id=excluded.organization_id,serial=excluded.serial,
        peer=excluded.peer,last_poll=excluded.last_poll,
        challenge=excluded.challenge,proof=null,proof_until=null
      where (n.organization_id,n.serial,n.peer)<>(excluded.organization_id,excluded.serial,excluded.peer)
         or n.last_poll<=excluded.last_poll-interval '5 minutes';
      if not found then
        update app.k90_pending_networks set last_poll=clock_timestamp() where device_id=device.id
          and last_poll<clock_timestamp()-interval '30 seconds';
      end if;
    end if;
    return null;
  end if;
  if p_operation='claim' then
    delete from app.k90_pending_networks where device_id=device.id;
  end if;$new$),
    ($old$j.created_at<clock_timestamp()-interval '30 minutes'$old$,
     $new$j.created_at<clock_timestamp()-interval '30 minutes'
          and (j.phase<>'backup' or network.confirmed_at is null or j.created_at>network.confirmed_at)$new$)
  ) as edits(before_text,after_text)
  loop
    if length(definition)-length(replace(definition,patch.before_text,''))<>length(patch.before_text) then
      raise exception 'Unexpected K90 relay definition at %',patch.before_text;
    end if;
    definition:=replace(definition,patch.before_text,patch.after_text);
  end loop;
  execute definition;
end;
$migration$;
