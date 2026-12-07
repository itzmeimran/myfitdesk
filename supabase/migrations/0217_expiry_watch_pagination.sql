-- Restrict current-term resolution to members with a possible expiry in this window.
create index if not exists member_subscriptions_expiry_watch_idx
  on public.member_subscriptions (organization_id, branch_id, end_date, member_id)
  where deleted_at is null and status in ('active', 'frozen', 'expired');

create or replace function public.expiry_watch_page(
  p_org uuid, p_branch uuid, p_today date, p_from date, p_to date,
  p_search text, p_latest boolean, p_page integer, p_focus uuid default null
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with recursive candidates as (
    select distinct s.member_id from public.member_subscriptions s
    where s.organization_id = p_org and s.branch_id = p_branch
      and s.deleted_at is null and s.status in ('active','frozen','expired')
      and s.end_date between p_from and p_to
  ), picked as (
    select m.id, trim(concat_ws(' ',m.first_name,m.last_name)) as name, m.phone_e164,
      coalesce(m.avatar_path,m.avatar_url) as avatar, t.id as subscription_id,
      t.group_id, t.end_date, t.plan_name_snapshot, t.status, t.start_date
    from candidates c join public.members m on m.id = c.member_id
    cross join lateral (
      select s.* from public.member_subscriptions s
      where s.member_id = m.id and s.organization_id = p_org and s.branch_id = p_branch
        and s.deleted_at is null and s.status in ('active','frozen','expired')
      order by case when s.status = 'expired' then 2 when s.start_date > p_today then 1
                    when s.end_date >= p_today then 0 else 2 end,
        case when s.status <> 'expired' and s.start_date > p_today then s.start_date end,
        s.end_date desc, s.id desc limit 1
    ) t
    where m.organization_id = p_org and m.branch_id = p_branch and m.status = 'active'
      and m.deleted_at is null and app.is_owner_or_staff(p_org)
      and t.status <> 'frozen' and (t.status = 'expired' or t.start_date <= p_today)
      and (p_search = '' or strpos(lower(concat_ws(' ',m.first_name,m.last_name)),lower(p_search)) > 0
        or strpos(lower(m.member_code),lower(p_search)) > 0 or strpos(m.phone_e164,p_search) > 0)
  ), coverage(member_id, ends_on) as (
    select id,end_date from picked
    union all
    select c.member_id,n.end_date from coverage c join picked p on p.id = c.member_id
    cross join lateral (
      select s.end_date from public.member_subscriptions s
      where s.organization_id = p_org and s.branch_id = p_branch and s.member_id = p.id
        and s.deleted_at is null and s.status in ('active','frozen')
        and (p.group_id is null or s.group_id = p.group_id)
        and s.start_date = c.ends_on + 1 and s.end_date > c.ends_on
      order by s.end_date desc limit 1
    ) n where p.status = 'active' and p.end_date >= p_today and c.ends_on <= p_to
  ), ranked as (
    select p.*, e.ends_on, row_number() over (order by
      case when p_latest then e.ends_on end desc, e.ends_on, lower(p.name), p.id) as pos
    from picked p join (select member_id,max(ends_on) as ends_on from coverage group by member_id) e
      on e.member_id = p.id where e.ends_on between p_from and p_to
  ), bounds as (
    select count(*) as total, coalesce((max(pos) filter (where subscription_id = p_focus) - 1) / 25 + 1,
      least(greatest(1,p_page), greatest(1,(count(*) + 24) / 25))) as page from ranked
  )
  select jsonb_build_object('total',b.total,'page',b.page,'rows',coalesce((
    select jsonb_agg(jsonb_build_object('memberId',id,'subscriptionId',subscription_id,'name',name,
      'avatarSource',avatar,'phone',phone_e164,'planName',plan_name_snapshot,
      'endDate',ends_on,'daysFromToday',ends_on - p_today) order by pos)
    from ranked where pos between (b.page-1)*25+1 and b.page*25
  ),'[]'::jsonb)) from bounds b
$$;
revoke all on function public.expiry_watch_page(uuid,uuid,date,date,date,text,boolean,integer,uuid)
  from public, anon, service_role;
grant execute on function public.expiry_watch_page(uuid,uuid,date,date,date,text,boolean,integer,uuid)
  to authenticated;
