-- Keep the owner's decision in Activity. Only a still-pending, deferred
-- challenge belongs in the reminders at the top of Notifications.
create unique index notifications_k90_deferral_idx on public.notifications (organization_id, entity_id)
  where type = 'k90_network_deferred';

create policy k90_network_logs_owner_read on public.notifications as restrictive for select to authenticated
  using (type not in ('k90_network_deferred','k90_network_confirmed') or app.is_owner(organization_id));
create policy k90_network_logs_trusted_insert on public.notifications as restrictive for insert to authenticated
  with check (type not in ('k90_network_deferred','k90_network_confirmed'));

-- Mobile push dispatch reads with elevated privileges. Keep these owner
-- activity entries inside the dashboard and preserve other mobile deliveries.
create or replace trigger enqueue_mobile_push after insert on public.notifications
  for each row when (new.type not in ('k90_network_deferred','k90_network_confirmed'))
  execute function app.enqueue_mobile_push();

create function public.k90_network_notices(p_organization_id uuid)
returns table(device_id uuid, serial text, challenge uuid, branch_id uuid, deferred boolean)
language sql stable security definer set search_path=pg_catalog as $$
  select n.device_id, n.serial, n.challenge, d.branch_id, exists (
    select 1 from public.notifications log where log.organization_id=p_organization_id
      and log.type='k90_network_deferred' and log.entity_id=n.challenge
  )
  from public.pending_k90_network_changes(p_organization_id) n
  join public.biometric_devices d on d.id=n.device_id
  order by n.serial
$$;

create function public.defer_k90_network_change(p_organization_id uuid,p_device_id uuid,p_challenge uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
  if auth.uid() is null or not app.is_owner(p_organization_id) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('k90-fingerprint:' || p_device_id::text,0));
  if not exists (select 1 from public.pending_k90_network_changes(p_organization_id) n
                 where n.device_id=p_device_id and n.challenge=p_challenge) then return false; end if;
  insert into public.notifications (organization_id,branch_id,type,title,description,entity_type,entity_id,created_by)
    select d.organization_id,d.branch_id,'k90_network_deferred','K90 network confirmation deferred',
      'The owner chose to review the new gym connection for terminal ' || d.serial || ' later.',
      'k90_network_change',p_challenge,auth.uid()
    from public.biometric_devices d where d.id=p_device_id and d.organization_id=p_organization_id
    on conflict (organization_id,entity_id) where type='k90_network_deferred' do nothing;
  return true;
end;
$$;
revoke all on function public.k90_network_notices(uuid), public.defer_k90_network_change(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.k90_network_notices(uuid), public.defer_k90_network_change(uuid,uuid,uuid)
  to authenticated;

create function app.log_k90_network_confirmation()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into public.notifications (organization_id,branch_id,type,title,description,entity_type,entity_id,created_by,created_at)
    select d.organization_id,d.branch_id,'k90_network_confirmed','K90 network confirmed',
      'The owner approved the new gym connection for terminal ' || d.serial || '.',
      'biometric_device',d.id,new.confirmed_by,new.confirmed_at
    from public.biometric_devices d where d.id=new.device_id;
  return null;
end;
$$;
revoke all on function app.log_k90_network_confirmation() from public,anon,authenticated,service_role;
create trigger log_k90_network_confirmation after update of confirmed_at on app.k90_fingerprint_relays
  for each row when (new.confirmed_at is distinct from old.confirmed_at and new.confirmed_at is not null
                     and new.confirmed_by is not null)
  execute function app.log_k90_network_confirmation();
