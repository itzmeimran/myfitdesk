-- Tracking only: installs no job, changes no automation switches or credit rules.
begin;

create table public.expiry_reminder_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  offsets integer[] not null default array[3,1,0],
  updated_at timestamptz not null default now(),
  check (cardinality(offsets) between 1 and 15 and offsets <@ array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14])
);

create table public.expiry_reminders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  member_id uuid not null,
  subscription_id uuid not null,
  reminder_type text not null default 'expiry',
  scheduled_date date not null,
  expiry_date date not null,
  offset_days integer not null,
  status text not null default 'pending' check (status in ('pending','manual_sent','queued','accepted','sent','delivered','failed')),
  case_status text not null default 'active' check (case_status in ('active','renewed','superseded','paused','archived')),
  channel text not null default 'manual' check (channel in ('manual','cloud')),
  sent_at timestamptz,
  sent_by uuid references auth.users(id) on delete set null,
  sent_by_name text,
  follow_up_at timestamptz,
  whatsapp_message_id uuid references public.whatsapp_messages(id) on delete set null,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id,organization_id) references public.branches(id,organization_id),
  foreign key (member_id,organization_id) references public.members(id,organization_id),
  foreign key (subscription_id,organization_id) references public.member_subscriptions(id,organization_id),
  unique (subscription_id,reminder_type,expiry_date,scheduled_date),
  unique (id,organization_id)
);
create index expiry_reminders_branch_due on public.expiry_reminders(organization_id,branch_id,scheduled_date,id);
create index expiry_reminders_member on public.expiry_reminders(organization_id,member_id,scheduled_date desc);
create index expiry_reminders_subscription on public.expiry_reminders(subscription_id);
create index if not exists expiry_tracking_subscription_member on public.member_subscriptions(organization_id,member_id);

create table public.expiry_reminder_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  reminder_id uuid not null,
  event_type text not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text,
  channel text not null,
  status text not null,
  note text,
  whatsapp_message_id uuid references public.whatsapp_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (reminder_id,organization_id) references public.expiry_reminders(id,organization_id) on delete cascade
);
create index expiry_reminder_events_timeline on public.expiry_reminder_events(organization_id,reminder_id,created_at desc,id);

-- A Graph response is acceptance, whereas this field is written only by the
-- signature-verified webhook. Existing 'sent' message rows mean API accepted.
alter table public.whatsapp_messages add column if not exists sent_confirmed_at timestamptz;
-- Normal sends use the existing authenticated message-write policy. Only the
-- trusted webhook/service path may supply evidence of a sent/delivered message.
create function app.guard_whatsapp_delivery_evidence() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('service_role','postgres','supabase_admin') and
    (case when tg_op='INSERT' then new.sent_confirmed_at is not null or new.delivered_at is not null or new.read_at is not null
      else (new.sent_confirmed_at,new.delivered_at,new.read_at) is distinct from (old.sent_confirmed_at,old.delivered_at,old.read_at) end) then
    raise exception 'Delivery confirmation can only be recorded by WhatsApp.' using errcode='42501';
  end if;
  return new;
end $$;
create trigger guard_whatsapp_delivery_evidence before insert or update of sent_confirmed_at,delivered_at,read_at on public.whatsapp_messages
for each row execute function app.guard_whatsapp_delivery_evidence();
revoke all on function app.guard_whatsapp_delivery_evidence() from public,anon,authenticated;

create function app.can_track_expiry(p_org uuid,p_branch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.staff_memberships s where s.organization_id=p_org
    and s.user_id=(select auth.uid()) and s.role in ('owner','staff') and s.access_status='active'
    and (s.branch_id is null or s.branch_id=p_branch)
  )
$$;
revoke all on function app.can_track_expiry(uuid,uuid) from public,anon;
grant execute on function app.can_track_expiry(uuid,uuid) to authenticated;

alter table public.expiry_reminder_settings enable row level security;
alter table public.expiry_reminders enable row level security;
alter table public.expiry_reminder_events enable row level security;
create policy expiry_settings_read on public.expiry_reminder_settings for select to authenticated
  using (organization_id=any(app.current_user_org_ids()));
create policy expiry_reminders_read on public.expiry_reminders for select to authenticated
  using (app.can_track_expiry(organization_id,branch_id));
create policy expiry_events_read on public.expiry_reminder_events for select to authenticated
  using (exists(select 1 from public.expiry_reminders r where r.id=reminder_id and r.organization_id=expiry_reminder_events.organization_id));
revoke all on public.expiry_reminder_settings,public.expiry_reminders,public.expiry_reminder_events from anon,authenticated;
grant select on public.expiry_reminder_settings,public.expiry_reminders,public.expiry_reminder_events to authenticated;
grant all on public.expiry_reminder_settings,public.expiry_reminders,public.expiry_reminder_events to service_role;

-- Every state change is audited, including automatic closures and corrections.
create function app.audit_expiry_reminder() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_actor_name text;
begin
  select nullif(trim(concat_ws(' ',first_name,last_name)),'') into v_actor_name from public.staff_memberships
    where user_id=auth.uid() and organization_id=new.organization_id;
  if tg_op='UPDATE' and new.case_status is distinct from old.case_status and old.case_status='active'
    and old.scheduled_date<(select (now() at time zone b.timezone)::date from public.branches b where b.id=old.branch_id)
    and (old.sent_at is null or (old.sent_at at time zone (select timezone from public.branches where id=old.branch_id))::date>old.scheduled_date)
    and not exists(select 1 from public.expiry_reminder_events where reminder_id=old.id and event_type='missed') then
    insert into public.expiry_reminder_events(organization_id,reminder_id,event_type,channel,status,created_at)
      select old.organization_id,old.id,'missed',old.channel,old.status,(old.scheduled_date+1)::timestamp at time zone b.timezone from public.branches b where b.id=old.branch_id;
  end if;
  if tg_op='INSERT' or (new.status,new.case_status,new.follow_up_at) is distinct from (old.status,old.case_status,old.follow_up_at) then
    insert into public.expiry_reminder_events(organization_id,reminder_id,event_type,actor_id,actor_name,channel,status,whatsapp_message_id)
    values(new.organization_id,new.id,case when tg_op='INSERT' then 'scheduled'
      when new.case_status is distinct from old.case_status then new.case_status else new.status end,
      auth.uid(),v_actor_name,new.channel,new.status,new.whatsapp_message_id);
  end if;
  return new;
end $$;
create trigger expiry_reminder_audit after insert or update on public.expiry_reminders
for each row execute function app.audit_expiry_reminder();

-- Materialize once on membership/configuration changes, never on screen reads.
-- All dates are calendar dates in the branch timezone, exactly like memberships.
create function app.sync_member_expiry_reminders(p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_member public.members; v_sub public.member_subscriptions; v_offsets integer[]; v_case text;
begin
  select * into v_member from public.members where id=p_member for update;
  if not found then return; end if;
  select offsets into v_offsets from public.expiry_reminder_settings where organization_id=v_member.organization_id;
  v_offsets:=coalesce(v_offsets,array[3,1,0]);
  for v_sub in select * from public.member_subscriptions where member_id=p_member and organization_id=v_member.organization_id loop
    v_case:='active';
    if v_member.deleted_at is not null or v_member.status<>'active' or v_sub.deleted_at is not null or v_sub.status='cancelled' then v_case:='superseded';
    elsif v_sub.status='frozen' then v_case:='paused';
    elsif exists(select 1 from public.member_subscriptions n where n.member_id=p_member and n.organization_id=v_sub.organization_id
      and n.id<>v_sub.id and n.deleted_at is null and n.status in ('active','frozen')
      and n.group_id is not distinct from v_sub.group_id and n.end_date>v_sub.end_date and n.start_date<=v_sub.end_date+1) then v_case:='renewed';
    end if;

    update public.expiry_reminders r set case_status=case when r.expiry_date<>v_sub.end_date or r.scheduled_date<v_sub.start_date then 'superseded'
        when r.channel='manual' and r.offset_days>=0 and not r.offset_days=any(v_offsets) then 'superseded' else v_case end,
      branch_id=v_member.branch_id,updated_at=now(),version=version+1
    where r.subscription_id=v_sub.id and r.case_status<>'archived'
      and (r.case_status is distinct from case when r.expiry_date<>v_sub.end_date or r.scheduled_date<v_sub.start_date then 'superseded'
        when r.channel='manual' and r.offset_days>=0 and not r.offset_days=any(v_offsets) then 'superseded' else v_case end or r.branch_id<>v_member.branch_id);

    if v_case='active' then
      insert into public.expiry_reminders(organization_id,branch_id,member_id,subscription_id,scheduled_date,expiry_date,offset_days)
      select v_sub.organization_id,v_member.branch_id,p_member,v_sub.id,v_sub.end_date-d,v_sub.end_date,d
      from (select distinct unnest(v_offsets) d) offsets where v_sub.end_date-d>=v_sub.start_date
      on conflict (subscription_id,reminder_type,expiry_date,scheduled_date) do nothing;
    end if;
  end loop;
end $$;
create function app.sync_expiry_subscription_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform app.sync_member_expiry_reminders(new.member_id); return new; end $$;
create trigger sync_expiry_subscription after insert or update of end_date,start_date,status,deleted_at,group_id on public.member_subscriptions
for each row execute function app.sync_expiry_subscription_trigger();
create function app.sync_expiry_member_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform app.sync_member_expiry_reminders(new.id); return new; end $$;
create trigger sync_expiry_member after update of status,deleted_at,branch_id on public.members
for each row execute function app.sync_expiry_member_trigger();

-- Private RPC implementation: direct writes remain denied to API clients.
-- Lock the member first (same lock as schedule synchronization), then the case.
create function app.act_on_expiry_reminder(p_id uuid,p_action text,p_version integer,p_note text default null,p_follow_up timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.expiry_reminders; v_name text; v_today date;
begin
  select * into r from public.expiry_reminders where id=p_id;
  if not found or not app.can_track_expiry(r.organization_id,r.branch_id) then raise exception 'Reminder not found or access denied' using errcode='42501'; end if;
  perform 1 from public.members where id=r.member_id for update;
  select * into r from public.expiry_reminders where id=p_id for update;
  if p_version is null then raise exception 'Refresh this reminder and try again.' using errcode='40001'; end if;
  select (now() at time zone timezone)::date into v_today from public.branches where id=r.branch_id;
  select coalesce(nullif(trim(concat_ws(' ',first_name,last_name)),''),'Gym team') into v_name
    from public.staff_memberships where user_id=auth.uid() and organization_id=r.organization_id;
  if p_action='confirm' and r.status in ('manual_sent','sent','delivered') then return to_jsonb(r); end if;
  if r.version<>p_version then raise exception 'This reminder changed. Refresh and try again.' using errcode='40001'; end if;
  if p_action='confirm' then
    if r.case_status<>'active' or r.scheduled_date>v_today then raise exception 'This reminder is no longer due.' using errcode='22023'; end if;
    update public.expiry_reminders set status='manual_sent',channel='manual',sent_at=now(),sent_by=auth.uid(),sent_by_name=v_name,follow_up_at=null,
      updated_at=now(),version=version+1 where id=p_id returning * into r;
  elsif p_action='correct' then
    if not app.is_owner(r.organization_id) and r.sent_by is distinct from auth.uid() then raise exception 'Only the sender or owner can correct this reminder.' using errcode='42501'; end if;
    if r.status<>'manual_sent' then raise exception 'Only a manual confirmation can be corrected.' using errcode='22023'; end if;
    if length(trim(coalesce(p_note,'')))<3 then raise exception 'Give a reason for the correction.' using errcode='22023'; end if;
    insert into public.expiry_reminder_events(organization_id,reminder_id,event_type,actor_id,actor_name,channel,status,note)
      values(r.organization_id,r.id,'corrected',auth.uid(),v_name,'manual','pending',left(trim(p_note),500));
    update public.expiry_reminders set status='pending',sent_at=null,sent_by=null,sent_by_name=null,updated_at=now(),version=version+1
      where id=p_id returning * into r;
  elsif p_action='archive' then
    if not app.is_owner(r.organization_id) then raise exception 'Only the gym owner can close a reminder.' using errcode='42501'; end if;
    if length(trim(coalesce(p_note,'')))<3 then raise exception 'Give a reason for closing this reminder.' using errcode='22023'; end if;
    insert into public.expiry_reminder_events(organization_id,reminder_id,event_type,actor_id,actor_name,channel,status,note)
      values(r.organization_id,r.id,'closed',auth.uid(),v_name,r.channel,r.status,left(trim(p_note),500));
    update public.expiry_reminders set case_status='archived',updated_at=now(),version=version+1 where id=p_id returning * into r;
  elsif p_action='follow_up' then
    if r.case_status<>'active' or r.status in ('manual_sent','sent','delivered') or p_follow_up is null or p_follow_up<=now() then raise exception 'Choose a pending reminder and a future follow-up time.' using errcode='22023'; end if;
    update public.expiry_reminders set follow_up_at=p_follow_up,updated_at=now(),version=version+1 where id=p_id returning * into r;
  elsif p_action='opened' then
    if r.case_status<>'active' or r.scheduled_date>v_today or r.status in ('manual_sent','queued','accepted','sent','delivered') then
      raise exception 'This reminder is no longer pending.' using errcode='22023'; end if;
    insert into public.expiry_reminder_events(organization_id,reminder_id,event_type,actor_id,actor_name,channel,status)
      values(r.organization_id,r.id,'opened',auth.uid(),v_name,'manual',r.status);
  else raise exception 'Unknown reminder action.' using errcode='22023'; end if;
  return to_jsonb(r);
end $$;
create function public.act_on_expiry_reminder(p_id uuid,p_action text,p_version integer,p_note text default null,p_follow_up timestamptz default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select app.act_on_expiry_reminder(p_id,p_action,p_version,p_note,p_follow_up)
$$;

create function app.set_expiry_reminder_schedule(p_org uuid,p_offsets integer[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_member uuid;
begin
  if auth.uid() is null or not app.is_owner(p_org) then raise exception 'Only the gym owner can change the schedule.' using errcode='42501'; end if;
  if p_offsets is null or cardinality(p_offsets) not between 1 and 15 or not p_offsets<@array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14]
    or array_position(p_offsets,null) is not null then raise exception 'Choose days between 0 and 14.' using errcode='22023'; end if;
  insert into public.expiry_reminder_settings(organization_id,offsets) values(p_org,array(select distinct unnest(p_offsets) order by 1 desc))
    on conflict(organization_id) do update set offsets=excluded.offsets,updated_at=now();
  for v_member in select id from public.members where organization_id=p_org loop perform app.sync_member_expiry_reminders(v_member); end loop;
end $$;
create function public.set_expiry_reminder_schedule(p_org uuid,p_offsets integer[]) returns void
language sql security invoker set search_path = '' as $$ select app.set_expiry_reminder_schedule(p_org,p_offsets) $$;

-- One filtered, paginated read and consistent counts, without REST's 1000-row cap.
create view public.expiry_reminder_dashboard with (security_invoker=true) as
select r.*,concat_ws(' ',m.first_name,m.last_name) member_name,m.phone_e164,m.avatar_path,m.avatar_url,
  s.plan_name_snapshot plan_name,b.timezone,
  (now() at time zone b.timezone)::date local_today,
  r.expiry_date-(now() at time zone b.timezone)::date days_remaining,
  r.status in ('manual_sent','sent','delivered') completed,
  case when r.case_status='renewed' then 'Renewed' when r.case_status='archived' then 'Closed'
    when r.case_status<>'active' then 'Replaced'
    when r.status='manual_sent' then case when (r.sent_at at time zone b.timezone)::date=(now() at time zone b.timezone)::date then 'Marked Sent Today' else 'Marked Sent' end
    when r.status='delivered' then 'Delivered' when r.status='sent' then 'Sent'
    when r.status='accepted' then 'Accepted by WhatsApp' when r.status='queued' then 'Queued'
    when r.follow_up_at<=now() then 'Follow-up Due'
    when r.scheduled_date<(now() at time zone b.timezone)::date then 'Missed'
    when r.scheduled_date=(now() at time zone b.timezone)::date then 'Pending Today' else 'Upcoming' end display_status
from public.expiry_reminders r join public.members m on m.id=r.member_id and m.organization_id=r.organization_id
join public.member_subscriptions s on s.id=r.subscription_id and s.organization_id=r.organization_id
join public.branches b on b.id=r.branch_id and b.organization_id=r.organization_id;
grant select on public.expiry_reminder_dashboard to authenticated;

create function public.list_expiry_reminders(p_org uuid,p_branch uuid,p_tab text default 'today',p_search text default '',p_filter text default 'all',p_page integer default 0,p_limit integer default 20)
returns jsonb language sql stable security invoker set search_path = '' as $$
with base as materialized (
  select *,row_number() over(partition by subscription_id order by (case_status='active') desc,scheduled_date desc,id) listing_rank
  from public.expiry_reminder_dashboard where organization_id=p_org and branch_id=p_branch
), filtered as materialized (
  select * from base where
  (case p_tab when 'today' then scheduled_date=local_today and case_status='active'
    when 'pending' then case_status='active' and not completed and (scheduled_date<=local_today or follow_up_at<=now())
    when 'contacted' then completed when 'expired' then days_remaining<=0 and case_status='active'
    when 'upcoming' then days_remaining between 1 and 7 and case_status='active'
    when 'history' then scheduled_date<=local_today or case_status<>'active' else false end)
  and (coalesce(p_search,'')='' or member_name ilike '%'||left(p_search,100)||'%' or phone_e164 ilike '%'||left(p_search,100)||'%')
  and (p_tab not in ('expired','upcoming') or listing_rank=1)
  and (case p_filter when 'all' then true when 'today' then days_remaining=0 when '3' then days_remaining between 0 and 3
    when '7' then days_remaining between 0 and 7 when 'contacted' then completed when 'uncontacted' then not completed
    when 'missed' then scheduled_date<local_today and not completed and case_status='active' else false end)
), page as (
  select * from filtered order by scheduled_date desc,id limit least(greatest(p_limit,1),50) offset greatest(p_page,0)*least(greatest(p_limit,1),50)
)
select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(page)||jsonb_build_object(
 'last_reminder_at',(select max(h.sent_at) from base h where h.member_id=page.member_id and h.completed),
 'contact_count',(select count(*) from base h where h.member_id=page.member_id and h.completed))) from page),'[]'::jsonb),
 'total',(select count(*) from filtered),'counts',(select jsonb_build_object(
 'today',count(*) filter(where scheduled_date=local_today and case_status='active'),
 'sentToday',count(*) filter(where (sent_at at time zone timezone)::date=local_today and completed),
 'pendingToday',count(*) filter(where scheduled_date=local_today and case_status='active' and not completed),
 'missed',count(*) filter(where scheduled_date<local_today and case_status='active' and not completed),
 'pending',count(*) filter(where case_status='active' and not completed and (scheduled_date<=local_today or follow_up_at<=now())),
 'contacted',count(*) filter(where completed),'history',count(*) filter(where scheduled_date<=local_today or case_status<>'active')) from base),
 'offsets',coalesce((select to_jsonb(offsets) from public.expiry_reminder_settings where organization_id=p_org),'[3,1,0]'::jsonb))
$$;

-- Mirror existing message attempts and delivery callbacks. Never enqueue here.
create function app.track_expiry_whatsapp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_sub public.member_subscriptions; v_rem public.expiry_reminders; v_offset integer; v_status text; v_day date; v_actor_name text;
begin
  if new.subscription_id is null or new.reminder_due_date is null or new.member_id is null
    or new.origin not in ('cron_reminder','single') then return new; end if;
  select * into v_sub from public.member_subscriptions where id=new.subscription_id and organization_id=new.organization_id and member_id=new.member_id;
  if not found then return new; end if;
  perform 1 from public.members where id=new.member_id for update;
  select (new.created_at at time zone b.timezone)::date into v_day from public.branches b where b.id=v_sub.branch_id;
  v_offset:=coalesce(new.reminder_offset_days,new.reminder_due_date-v_day);
  insert into public.expiry_reminders(organization_id,branch_id,member_id,subscription_id,scheduled_date,expiry_date,offset_days,channel)
    values(new.organization_id,v_sub.branch_id,new.member_id,new.subscription_id,new.reminder_due_date-v_offset,new.reminder_due_date,v_offset,'cloud')
    on conflict(subscription_id,reminder_type,expiry_date,scheduled_date) do nothing;
  select * into v_rem from public.expiry_reminders where subscription_id=new.subscription_id and expiry_date=new.reminder_due_date
    and scheduled_date=new.reminder_due_date-v_offset and reminder_type='expiry' for update;
  v_status:=case when new.delivered_at is not null or new.read_at is not null then 'delivered' when new.sent_confirmed_at is not null and new.status<>'failed' then 'sent'
    when new.status in ('sent','delivered','read') then 'accepted' when new.status in ('failed','skipped') then 'failed' else 'queued' end;
  if tg_op='INSERT' or (new.status,new.sent_confirmed_at) is distinct from (old.status,old.sent_confirmed_at) then
    select nullif(trim(concat_ws(' ',first_name,last_name)),'') into v_actor_name from public.staff_memberships
      where user_id=auth.uid() and organization_id=new.organization_id;
    insert into public.expiry_reminder_events(organization_id,reminder_id,event_type,actor_id,actor_name,channel,status,whatsapp_message_id)
      values(new.organization_id,v_rem.id,'cloud_'||case when new.status in ('failed','skipped') then 'failed' else v_status end,
        auth.uid(),v_actor_name,'cloud',case when new.status in ('failed','skipped') then 'failed' else v_status end,new.id);
  end if;
  -- Late failed/queued attempts cannot erase an explicit confirmation or delivery.
  if v_rem.status<>'manual_sent' and (v_rem.status<>'delivered' or v_status='delivered')
    and (v_rem.whatsapp_message_id is null or v_rem.whatsapp_message_id=new.id or new.created_at>=
      (select created_at from public.whatsapp_messages where id=v_rem.whatsapp_message_id)) then
    update public.expiry_reminders set status=v_status,channel='cloud',whatsapp_message_id=new.id,
      sent_at=case when v_status in ('sent','delivered') then coalesce(new.sent_confirmed_at,new.delivered_at,new.read_at) else null end,
      sent_by=coalesce(v_rem.sent_by,auth.uid()),sent_by_name=coalesce(v_rem.sent_by_name,v_actor_name),
      follow_up_at=case when v_status in ('sent','delivered') then null else follow_up_at end,updated_at=now(),version=version+1
      where id=v_rem.id and (status,whatsapp_message_id,sent_at) is distinct from
        (v_status,new.id,case when v_status in ('sent','delivered') then coalesce(new.sent_confirmed_at,new.delivered_at,new.read_at) else null end);
  end if;
  perform app.sync_member_expiry_reminders(new.member_id);
  return new;
end $$;
create trigger track_expiry_whatsapp after insert or update of status,sent_confirmed_at,delivered_at,read_at on public.whatsapp_messages
for each row execute function app.track_expiry_whatsapp();

-- Serialize Cloud API attempts against manual completions and concurrent staff.
-- This runs before credits or an external API call can happen.
create function app.claim_expiry_whatsapp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.member_subscriptions; r public.expiry_reminders; v_offset integer; v_day date;
begin
  if new.subscription_id is null or new.reminder_due_date is null or new.member_id is null or new.origin not in ('single','cron_reminder') then return new; end if;
  select * into s from public.member_subscriptions where id=new.subscription_id and organization_id=new.organization_id and member_id=new.member_id;
  if not found then raise exception 'Membership not found.' using errcode='22023'; end if;
  if auth.uid() is not null and not app.can_track_expiry(new.organization_id,s.branch_id) then raise exception 'Access denied.' using errcode='42501'; end if;
  perform app.sync_member_expiry_reminders(s.member_id);
  select (new.created_at at time zone b.timezone)::date into v_day from public.branches b where b.id=s.branch_id;
  v_offset:=coalesce(new.reminder_offset_days,new.reminder_due_date-v_day);
  if s.end_date<>new.reminder_due_date or s.status not in ('active','expired') or s.deleted_at is not null
    or exists(select 1 from public.member_subscriptions n where n.member_id=s.member_id and n.organization_id=s.organization_id
      and n.id<>s.id and n.deleted_at is null and n.status in ('active','frozen') and n.group_id is not distinct from s.group_id
      and n.end_date>s.end_date and n.start_date<=s.end_date+1) then
    raise exception 'Membership has changed or renewed.' using errcode='22023'; end if;
  new.reminder_offset_days:=v_offset;
  select * into r from public.expiry_reminders where subscription_id=s.id and expiry_date=new.reminder_due_date
    and scheduled_date=new.reminder_due_date-v_offset for update;
  if found and (r.case_status in ('renewed','archived','paused') or r.status in ('manual_sent','queued','accepted','sent','delivered')) then
    raise exception 'Reminder already handled or in progress.' using errcode='23505'; end if;
  return new;
end $$;
create trigger claim_expiry_whatsapp before insert on public.whatsapp_messages
for each row execute function app.claim_expiry_whatsapp();
revoke all on function app.claim_expiry_whatsapp() from public,anon,authenticated;

create function public.expiry_reminder_dispatch_allowed(p_org uuid,p_sub uuid,p_expiry date,p_offset integer)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists(select 1 from public.expiry_reminders r where r.organization_id=p_org and r.subscription_id=p_sub
    and r.expiry_date=p_expiry and r.scheduled_date=p_expiry-p_offset and r.case_status='active'
    and r.status not in ('manual_sent','sent','delivered'))
$$;
revoke all on function public.expiry_reminder_dispatch_allowed(uuid,uuid,date,integer) from public,anon,authenticated;
grant execute on function public.expiry_reminder_dispatch_allowed(uuid,uuid,date,integer) to service_role;

-- Populate historical due dates even for gyms that have never opened the screen.
do $$ declare m uuid; begin
  for m in select id from public.members loop perform app.sync_member_expiry_reminders(m); end loop;
end $$;
-- Fire only the new tracker, without touching the live queue or credit ledger.
create temporary table expiry_whatsapp_backfill (like public.whatsapp_messages including defaults) on commit drop;
create trigger import_expiry_whatsapp after insert on expiry_whatsapp_backfill
for each row execute function app.track_expiry_whatsapp();
insert into expiry_whatsapp_backfill select * from public.whatsapp_messages
where subscription_id is not null and reminder_due_date is not null and member_id is not null and origin in ('cron_reminder','single')
order by created_at;

create function public.expiry_reminder_timeline(p_org uuid,p_member uuid,p_page integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
with events as (
 select e.id,e.event_type,e.actor_name,e.channel,e.status,e.note,e.created_at,r.scheduled_date,r.expiry_date
 from public.expiry_reminder_events e join public.expiry_reminders r on r.id=e.reminder_id and r.organization_id=e.organization_id
 where r.organization_id=p_org and r.member_id=p_member
 union all
 select r.id,'missed',null,r.channel,r.status,null,(r.scheduled_date+1)::timestamp at time zone b.timezone,r.scheduled_date,r.expiry_date
 from public.expiry_reminders r join public.branches b on b.id=r.branch_id
 where r.organization_id=p_org and r.member_id=p_member and r.scheduled_date<(now() at time zone b.timezone)::date
 and (r.sent_at is null or (r.sent_at at time zone b.timezone)::date>r.scheduled_date)
 and r.case_status='active'
 and not exists(select 1 from public.expiry_reminder_events e where e.reminder_id=r.id and e.event_type='missed')
), page as (select * from events order by created_at desc,id limit 30 offset greatest(p_page,0)*30)
select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb),'total',(select count(*) from events))
$$;
revoke all on function public.expiry_reminder_timeline(uuid,uuid,integer) from public,anon;
grant execute on function public.expiry_reminder_timeline(uuid,uuid,integer) to authenticated;

-- Trigger functions and synchronization are never client-callable.
revoke all on function app.audit_expiry_reminder(),app.sync_member_expiry_reminders(uuid),app.sync_expiry_subscription_trigger(),app.sync_expiry_member_trigger(),app.track_expiry_whatsapp() from public,anon,authenticated;
revoke all on function app.act_on_expiry_reminder(uuid,text,integer,text,timestamptz),app.set_expiry_reminder_schedule(uuid,integer[]) from public,anon;
grant execute on function app.act_on_expiry_reminder(uuid,text,integer,text,timestamptz),app.set_expiry_reminder_schedule(uuid,integer[]) to authenticated;
revoke all on function public.act_on_expiry_reminder(uuid,text,integer,text,timestamptz),public.set_expiry_reminder_schedule(uuid,integer[]),public.list_expiry_reminders(uuid,uuid,text,text,text,integer,integer) from public,anon;
grant execute on function public.act_on_expiry_reminder(uuid,text,integer,text,timestamptz),public.set_expiry_reminder_schedule(uuid,integer[]),public.list_expiry_reminders(uuid,uuid,text,text,text,integer,integer) to authenticated;
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.expiry_reminders;
    alter publication supabase_realtime add table public.expiry_reminder_settings;
  end if;
end $$;
commit;
