-- 0116: private device registry + durable, grouped Expo delivery.
-- Deploy /api/cron/mobile-push before applying. Existing notification RLS
-- and web history are unchanged. No tokens/payloads are exposed to clients.
begin;
grant usage on schema app to service_role;

create table public.mobile_push_devices (
  installation_hash text primary key check (installation_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  expo_token text not null unique check (expo_token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$' and length(expo_token) <= 256),
  enabled boolean not null default true,
  refreshed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  leased_until timestamptz,
  lease uuid
);
create index mobile_push_devices_org_idx on public.mobile_push_devices (organization_id) where enabled;
alter table public.mobile_push_devices enable row level security;
revoke all on public.mobile_push_devices from public, anon, authenticated;
grant all on public.mobile_push_devices to service_role;

create table public.mobile_push_jobs (
  id uuid primary key default gen_random_uuid(),
  installation_hash text not null references public.mobile_push_devices(installation_hash) on delete cascade,
  notification_id uuid not null references public.notifications(id) on delete cascade,
  state text not null default 'pending' check (state in ('pending','ticket','done','skipped','failed')),
  available_at timestamptz not null default (now() + interval '10 seconds'),
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  lease uuid,
  ticket_id text,
  ticket_at timestamptz,
  last_error text,
  unique (installation_hash, notification_id)
);
create index mobile_push_jobs_due_idx on public.mobile_push_jobs (available_at, installation_hash) where state in ('pending','ticket');
create index mobile_push_jobs_device_idx on public.mobile_push_jobs (installation_hash);
create index mobile_push_jobs_notification_idx on public.mobile_push_jobs (notification_id);
alter table public.mobile_push_jobs enable row level security;
revoke all on public.mobile_push_jobs from public, anon, authenticated;
grant all on public.mobile_push_jobs to service_role;

-- The install capability is random, kept in Android Keystore and hashed by
-- the web adapter. It lets one physical install move accounts/workspaces;
-- user/org/session always come from verified server-side context.
-- SECURITY DEFINER is confined to the private table operation. It cannot
-- register without a live auth session and active membership in that gym.
create function public.register_mobile_push_device(p_installation_hash text, p_organization_id uuid, p_expo_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_session uuid := nullif(auth.jwt()->>'session_id','')::uuid;
begin
  if v_user is null or v_session is null or not exists (
    select 1 from auth.sessions s where s.id = v_session and s.user_id = v_user
      and (s.not_after is null or s.not_after > now())
  ) or not exists (
    select 1 from public.staff_memberships m join public.organizations o on o.id = m.organization_id
    where m.user_id = v_user and m.organization_id = p_organization_id and m.access_status = 'active'
      and not m.must_change_password and m.deletion_requested_at is null and o.deletion_requested_at is null
  ) then raise exception 'Sign in to an active workspace first.' using errcode = '42501'; end if;
  -- All table constraints also apply to direct RPC callers.
  insert into public.mobile_push_devices (installation_hash,user_id,organization_id,session_id,expo_token)
    values (p_installation_hash,v_user,p_organization_id,v_session,p_expo_token)
  on conflict (installation_hash) do update set user_id = excluded.user_id,
    organization_id = excluded.organization_id, session_id = excluded.session_id,
    expo_token = excluded.expo_token, enabled = true, refreshed_at = now(), expires_at = now() + interval '30 days';
exception when unique_violation or check_violation then
  -- Avoid exposing a constraint DETAIL containing a token to API monitors.
  raise exception 'Could not save this notification registration.' using errcode = '22023';
end $$;
revoke all on function public.register_mobile_push_device(text,uuid,text) from public, anon;
grant execute on function public.register_mobile_push_device(text,uuid,text) to authenticated;

create function public.unregister_mobile_push_device(p_installation_hash text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  delete from public.mobile_push_devices where installation_hash = p_installation_hash and user_id = auth.uid()
    and session_id = nullif(auth.jwt()->>'session_id','')::uuid;
end $$;
revoke all on function public.unregister_mobile_push_device(text) from public, anon;
grant execute on function public.unregister_mobile_push_device(text) to authenticated;

-- Never send a job captured under an earlier account, token or workspace.
create function app.mobile_push_device_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.user_id,new.organization_id,new.session_id,new.expo_token) is distinct from
      (old.user_id,old.organization_id,old.session_id,old.expo_token) then
    delete from public.mobile_push_jobs where installation_hash = new.installation_hash;
    new.lease := null;
    new.leased_until := null;
  end if;
  return new;
end $$;
revoke all on function app.mobile_push_device_changed() from public, anon, authenticated;
create trigger mobile_push_device_changed before update on public.mobile_push_devices
  for each row execute function app.mobile_push_device_changed();

-- Service-worker predicate. Mirrors notification visibility plus current
-- membership, branch, account-deletion, session-revocation and read state.
-- No stored role/branch snapshot is treated as authority.
create function app.mobile_push_allowed(d public.mobile_push_devices,n public.notifications)
returns boolean language sql stable security definer set search_path = '' as $$
  select d.enabled and d.expires_at > now() and n.organization_id = d.organization_id
    and n.created_by is distinct from d.user_id and n.created_at > now() - interval '24 hours'
    and exists (select 1 from auth.sessions s where s.id = d.session_id and s.user_id = d.user_id
      and (s.not_after is null or s.not_after > now()))
    and exists (select 1 from auth.users u where u.id = d.user_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now()))
    and exists (select 1 from public.staff_memberships m join public.organizations o on o.id = m.organization_id
      where m.user_id = d.user_id and m.organization_id = d.organization_id
      and m.access_status = 'active' and not m.must_change_password
      and m.deletion_requested_at is null and o.deletion_requested_at is null
      and (n.branch_id is null or m.branch_id is null or m.branch_id = n.branch_id)
      and (m.role = 'owner' or n.type not in ('payment_received','payment_refunded','payment_edited','payment_voided')
        or (m.role = 'staff' and n.created_by = d.user_id)))
    and not exists (select 1 from public.notification_reads r where r.notification_id = n.id and r.user_id = d.user_id);
$$;
revoke all on function app.mobile_push_allowed(public.mobile_push_devices,public.notifications) from public, anon, authenticated;
grant execute on function app.mobile_push_allowed(public.mobile_push_devices,public.notifications) to service_role;

create function app.enqueue_mobile_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mobile_push_jobs (installation_hash,notification_id)
    select d.installation_hash,new.id from public.mobile_push_devices d
    where d.organization_id = new.organization_id and app.mobile_push_allowed(d,new)
    on conflict do nothing;
  return new;
end $$;
revoke all on function app.enqueue_mobile_push() from public, anon, authenticated;
create trigger enqueue_mobile_push after insert on public.notifications for each row execute function app.enqueue_mobile_push();

-- One leased device per claim keeps related activity together. SKIP LOCKED
-- and a 3-minute lease permit concurrent workers and crash recovery.
create function public.claim_mobile_push_jobs()
returns jsonb language plpgsql set search_path = '' as $$
declare d public.mobile_push_devices; v_lease uuid := gen_random_uuid(); v_rows jsonb;
begin
  select * into d from public.mobile_push_devices dev where dev.enabled
    and (dev.leased_until is null or dev.leased_until < now())
    and exists (select 1 from public.mobile_push_jobs j where j.installation_hash = dev.installation_hash
      and j.state in ('pending','ticket') and j.available_at <= now())
    order by dev.refreshed_at for update skip locked limit 1;
  if not found then return null; end if;
  update public.mobile_push_devices set leased_until = now() + interval '3 minutes', lease = v_lease where installation_hash = d.installation_hash;
  update public.mobile_push_jobs j set state = 'skipped', lease = null
    from public.notifications n where j.installation_hash = d.installation_hash and j.notification_id = n.id
    and j.state = 'pending' and not app.mobile_push_allowed(d,n);
  -- Do not split a just-written member/plan/payment sequence at the batch
  -- boundary: wait until no pending row for this device is still settling.
  with picked as (
    select j.id from public.mobile_push_jobs j where j.installation_hash = d.installation_hash
      and j.state in ('pending','ticket') and j.available_at <= now()
      and (j.state = 'ticket' or j.created_at < now() - interval '1 minute' or not exists (select 1 from public.mobile_push_jobs fresh
        where fresh.installation_hash = d.installation_hash and fresh.state = 'pending' and fresh.available_at > now() and fresh.attempts = 0))
    order by j.created_at limit 300
  ), claimed as (
    update public.mobile_push_jobs j set lease = v_lease, attempts = j.attempts + 1
      from picked where j.id = picked.id returning j.*
  ) select jsonb_agg(to_jsonb(c) || jsonb_build_object('notification',to_jsonb(n))) into v_rows
      from claimed c join public.notifications n on n.id = c.notification_id;
  return jsonb_build_object('device',to_jsonb(d),'lease',v_lease,'jobs',coalesce(v_rows,'[]'::jsonb));
end $$;
revoke all on function public.claim_mobile_push_jobs() from public, anon, authenticated;
grant execute on function public.claim_mobile_push_jobs() to service_role;

-- A second, immediate check before an external request closes the gap
-- between a claim and access being disabled or the install changing user.
create function public.mobile_push_claim_is_current(p_installation_hash text,p_lease uuid,p_notification_ids uuid[])
returns boolean language sql stable set search_path = '' as $$
  select cardinality(p_notification_ids) > 0 and cardinality(p_notification_ids) = (select count(*) from public.mobile_push_devices d join public.mobile_push_jobs j using (installation_hash)
    join public.notifications n on n.id = j.notification_id where d.installation_hash = p_installation_hash
    and j.lease = p_lease and j.state = 'pending' and j.notification_id = any(p_notification_ids) and app.mobile_push_allowed(d,n));
$$;
revoke all on function public.mobile_push_claim_is_current(text,uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.mobile_push_claim_is_current(text,uuid,uuid[]) to service_role;

-- Idle ticks perform no HTTP calls. Reuse existing Vault deployment URLs,
-- cron auth and dev protection bypass; no new secret is stored in SQL.
create function app.dispatch_mobile_push() returns void
language plpgsql security definer set search_path = '' as $$
declare base_url text; secret text; bypass text;
begin
  delete from public.mobile_push_jobs where created_at < now() - interval '7 days';
  delete from public.mobile_push_devices where expires_at < now();
  if not exists (select 1 from public.mobile_push_jobs where state in ('pending','ticket') and available_at <= now()) then return; end if;
  select rtrim(decrypted_secret,'/') into base_url from vault.decrypted_secrets where name = 'myfitdesk_base_url';
  if base_url = 'https://myfitdesk.app' then base_url := 'https://www.myfitdesk.app'; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cron_secret';
  select decrypted_secret into bypass from vault.decrypted_secrets where name = 'vercel_protection_bypass';
  if base_url not in ('https://dev.myfitdesk.app','https://www.myfitdesk.app') or base_url is null or nullif(trim(secret),'') is null
    or (base_url = 'https://dev.myfitdesk.app' and nullif(trim(bypass),'') is null) then return; end if;
  perform net.http_get(url := base_url || '/api/cron/mobile-push',
    headers := jsonb_build_object('Authorization','Bearer ' || secret)
      || case when nullif(trim(bypass),'') is null then '{}'::jsonb else jsonb_build_object('x-vercel-protection-bypass',bypass) end,
    timeout_milliseconds := 55000);
end $$;
revoke all on function app.dispatch_mobile_push() from public, anon, authenticated, service_role;
select cron.schedule('mobile-push-dispatch','* * * * *','select app.dispatch_mobile_push()');
commit;
